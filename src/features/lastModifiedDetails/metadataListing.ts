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

/** The Metadata API lists at most this many types in one call */
const TYPES_PER_CALL = 3;

/** Listings on their way, so that requests made at the same moment (open, focus, timer) share one call */
const pending = new WeakMap<SfCore.Connection, Map<string, Promise<ListedItem[]>>>();

function listTypes(
    connection: SfCore.Connection,
    types: readonly string[],
    folder: string | undefined,
    forceRefresh: boolean,
): Promise<ListedItem[]> {
    let calls = pending.get(connection);
    if (!calls) {
        calls = new Map();
        pending.set(connection, calls);
    }

    const key = `${types.join()}:${folder ?? ''}`;
    // A forced refresh (after a save) must not settle for an answer asked for before it
    const running = forceRefresh ? undefined : calls.get(key);
    if (running) {
        return running;
    }

    const items = connection.metadata
        .list(types.map((type) => (folder ? { type, folder } : { type })))
        // A single result comes back as an object, none as null/undefined
        .then((result) => [result ?? []].flat() as unknown as ListedItem[]);
    calls.set(key, items);
    const done = () => {
        if (calls.get(key) === items) {
            calls.delete(key);
        }
    };
    items.then(done, done);
    return items;
}

/** Who was last seen changing a custom metadata record, and at which SystemModstamp */
const knownRecords = new WeakMap<SfCore.Connection, Map<string, ListedItem>>();

async function queryModstamp(connection: SfCore.Connection, fullName: string): Promise<string | undefined> {
    const [type, record] = fullName.split('.');
    // The type name goes into the FROM clause, so it must be a plain identifier
    if (!/^\w+$/.test(type) || !record) {
        return undefined;
    }
    try {
        const result = await connection.query<{ SystemModstamp: string }>(
            `SELECT SystemModstamp FROM ${type}__mdt WHERE QualifiedApiName = '${soqlEscape(record)}'`,
        );
        return result.records[0]?.SystemModstamp;
    } catch (error) {
        // No access to the type, for example: the record is then reported as undated
        Logger.warn(`Could not read SystemModstamp of ${fullName}: ${error}`, 'MetadataListing.queryModstamp');
        return undefined;
    }
}

/**
 * The listing names who changed a custom metadata record but dates it 1970. The record's SystemModstamp has
 * the date; no API field on it holds the user. While the stamp stays the same, so does the user, and the
 * listing is not asked again.
 */
async function findCustomMetadata(
    connection: SfCore.Connection,
    fullName: string,
    forceRefresh: boolean,
): Promise<ListingResult> {
    let records = knownRecords.get(connection);
    if (!records) {
        records = new Map();
        knownRecords.set(connection, records);
    }

    const modified = await queryModstamp(connection, fullName);
    const known = records.get(fullName);
    if (!forceRefresh && known && known.lastModifiedDate === modified) {
        return known;
    }

    const listed = await listTypes(connection, ['CustomMetadata'], undefined, forceRefresh);
    const item = listed.find((entry) => entry.fullName === fullName);
    if (!item) {
        return 'missing';
    }
    if (!modified) {
        return 'undated';
    }
    const found = { ...item, lastModifiedDate: modified };
    records.set(fullName, found);
    return found;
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
 * @param forceRefresh Do not join a call that is already running
 */
export async function findInListing(
    connection: SfCore.Connection,
    info: MetadataInfo,
    forceRefresh: boolean,
): Promise<ListingResult> {
    const wanted = decodeName(info.apiName);
    const childTypes = CONTAINER_TYPES[info.type];
    let matches: ListedItem[];

    if (info.type === 'CustomMetadata') {
        return findCustomMetadata(connection, wanted, forceRefresh);
    }

    if (childTypes) {
        const calls: Promise<ListedItem[]>[] = [];
        for (let i = 0; i < childTypes.length; i += TYPES_PER_CALL) {
            calls.push(listTypes(connection, childTypes.slice(i, i + TYPES_PER_CALL), undefined, forceRefresh));
        }
        const listed = await Promise.all(calls);
        matches = listed.flat().filter((item) =>
            // There is one labels file for the project; managed package labels are not in it
            info.type === 'CustomLabels' ? !item.fullName.includes('__') : item.fullName.startsWith(`${wanted}.`),
        );
    } else {
        const items = await listTypes(connection, [info.type], info.folder, forceRefresh);
        // Folder items: the org names them by their folder, the source path may hold parent folders too
        const names = info.folder ? [wanted, wanted.split('/').slice(-2).join('/')] : [wanted];
        matches = items.filter((item) => names.includes(decodeName(item.fullName)));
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
