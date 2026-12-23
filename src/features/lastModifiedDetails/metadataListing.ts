import type * as SfCore from '@salesforce/core';
import type { MetadataInfo } from '../../utils/metadataUtils';
import { Logger } from '../../utils/logger';
import { soqlEscape } from '../../utils/validation';

/** Who changed a component and when */
export interface FoundRecord {
    lastModifiedByName: string;
    lastModifiedDate: string;
    lastModifiedById: string;
}

/** `missing`: not in the org. `undated`: in the org, but Salesforce records no modification for it. */
export type ListingResult = FoundRecord | 'missing' | 'undated';

interface ListedItem extends FoundRecord {
    fullName: string;
}

/**
 * Files that hold many rules: the org only dates the rules inside them, so the newest rule is reported.
 */
const CONTAINER_TYPES: Readonly<Record<string, readonly string[]>> = {
    AssignmentRules: ['AssignmentRule'],
    AutoResponseRules: ['AutoResponseRule'],
    CustomLabels: ['CustomLabel'],
    EscalationRules: ['EscalationRule'],
    MatchingRules: ['MatchingRule'],
    SharingRules: ['SharingCriteriaRule', 'SharingGuestRule', 'SharingOwnerRule'],
    Workflow: [
        'WorkflowAlert',
        'WorkflowFieldUpdate',
        'WorkflowKnowledgePublish',
        'WorkflowOutboundMessage',
        'WorkflowRule',
        'WorkflowSend',
        'WorkflowTask',
    ],
};

/** A whole type is listed at once, so reuse it for a while instead of asking on every poll */
const CACHE_MS = 60_000;

const cache = new WeakMap<SfCore.Connection, Map<string, { at: number; items: Promise<ListedItem[]> }>>();

function listType(
    connection: SfCore.Connection,
    type: string,
    folder: string | undefined,
    forceRefresh: boolean,
): Promise<ListedItem[]> {
    let entries = cache.get(connection);
    if (!entries) {
        entries = new Map();
        cache.set(connection, entries);
    }

    const key = `${type}:${folder ?? ''}`;
    const cached = entries.get(key);
    if (cached && !forceRefresh && Date.now() - cached.at < CACHE_MS) {
        return cached.items;
    }

    const items = connection.metadata
        .list([folder ? { type, folder } : { type }])
        // A single result comes back as an object, none as null/undefined
        .then((result) => [result ?? []].flat() as unknown as ListedItem[]);
    entries.set(key, { at: Date.now(), items });
    // Do not cache failures
    items.catch(() => entries.delete(key));
    return items;
}

/**
 * The listing names who changed a custom metadata record but dates it 1970. The record's SystemModstamp has
 * the date; no API field on it holds the user.
 */
async function readModstamp(connection: SfCore.Connection, item: ListedItem): Promise<ListedItem> {
    const [type, record] = item.fullName.split('.');
    // The type name goes into the FROM clause, so it must be a plain identifier
    if (!/^\w+$/.test(type) || !record) {
        return item;
    }
    try {
        const result = await connection.query<{ SystemModstamp: string }>(
            `SELECT SystemModstamp FROM ${type}__mdt WHERE QualifiedApiName = '${soqlEscape(record)}'`,
        );
        const modified = result.records[0]?.SystemModstamp;
        return modified ? { ...item, lastModifiedDate: modified } : item;
    } catch (error) {
        // No access to the type, for example: the record is then reported as undated
        Logger.warn(`Could not read SystemModstamp of ${item.fullName}: ${error}`, 'MetadataListing.readModstamp');
        return item;
    }
}

/** The org URL-encodes some names (page layouts), and so may the file name */
function decodeName(name: string): string {
    try {
        return decodeURIComponent(name);
    } catch {
        return name;
    }
}

/** Salesforce reports 1970-01-01 for things nobody has modified */
function isDated(item: ListedItem): boolean {
    return new Date(item.lastModifiedDate).getTime() > 0;
}

/**
 * Find a component in the Metadata API listing of its type
 * @param connection Connection to the org
 * @param info Type and API name taken from the file path
 * @param forceRefresh Ignore recently listed results
 */
export async function findInListing(
    connection: SfCore.Connection,
    info: MetadataInfo,
    forceRefresh: boolean,
): Promise<ListingResult> {
    const wanted = decodeName(info.apiName);
    const childTypes = CONTAINER_TYPES[info.type];
    let matches: ListedItem[];

    if (childTypes) {
        const listed = await Promise.all(childTypes.map((type) => listType(connection, type, undefined, forceRefresh)));
        matches = listed.flat().filter((item) =>
            // There is one labels file for the project; managed package labels are not in it
            info.type === 'CustomLabels' ? !item.fullName.includes('__') : item.fullName.startsWith(`${wanted}.`),
        );
    } else {
        const items = await listType(connection, info.type, info.folder, forceRefresh);
        // Folder items: the org names them by their folder, the source path may hold parent folders too
        const names = info.folder ? [wanted, wanted.split('/').slice(-2).join('/')] : [wanted];
        matches = items.filter((item) => names.includes(decodeName(item.fullName)));

        if (info.type === 'CustomMetadata' && matches.length) {
            matches = [await readModstamp(connection, matches[0])];
        }
    }

    if (!matches.length) {
        // A file with no rules in it, or a standard field nobody changed, is not listed but does exist
        const standardField = info.type === 'CustomField' && !wanted.split('.').pop()?.includes('__');
        return childTypes || standardField ? 'undated' : 'missing';
    }
    const newest = matches
        .filter(isDated)
        .sort((a, b) => Date.parse(b.lastModifiedDate) - Date.parse(a.lastModifiedDate))[0];
    return newest ?? 'undated';
}
