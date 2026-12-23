import * as path from 'path';
import { Logger } from './logger';
import { isRegularFilePath } from './fileUtils';
import { METADATA_TYPES } from './metadataTypes';

/**
 * Metadata information about a Salesforce component
 */
export interface MetadataInfo {
    type: string;
    apiName: string;
    /** Set when the item is found by listing its type in the org rather than by a Tooling API query */
    listed?: boolean;
    /** Org folder to list (reports, dashboards, documents, email templates) */
    folder?: string;
}

const MAX_CACHE_ENTRIES = 500;

// Bounded (LRU) cache for metadata info to prevent repeated extraction
const metadataInfoCache = new Map<string, MetadataInfo | null>();

/** Single-file metadata types identified by file extension (file name is the API name). */
const EXTENSION_TYPES: ReadonlyArray<{ extension: string; type: string }> = [
    { extension: '.cls', type: 'ApexClass' },
    { extension: '.trigger', type: 'ApexTrigger' },
    { extension: '.page', type: 'ApexPage' },
    { extension: '.component', type: 'ApexComponent' },
];

/** Bundle metadata types identified by the folder containing the component (folder name is the API name). */
const BUNDLE_TYPES: ReadonlyArray<{ folder: string; type: string }> = [
    { folder: 'lwc', type: 'LightningComponentBundle' },
    { folder: 'aura', type: 'AuraDefinitionBundle' },
];

/** Types whose items live in org folders and can only be listed folder by folder */
const FOLDER_TYPES: ReadonlySet<string> = new Set(['Dashboard', 'EmailTemplate', 'Report']);

const METADATA_DIRECTORIES: ReadonlySet<string> = new Set(Object.keys(METADATA_TYPES).map((key) => key.split('/')[0]));

/** Custom object suffixes; the CustomObject `DeveloperName` is the name without suffix and namespace. */
const CUSTOM_OBJECT_NAME = /^(?:[A-Za-z0-9]+__)?(.+?)__(?:c|mdt|e|b)$/;

function remember(filePath: string, info: MetadataInfo | null): MetadataInfo | null {
    if (metadataInfoCache.size >= MAX_CACHE_ENTRIES) {
        const oldest = metadataInfoCache.keys().next().value;
        if (oldest !== undefined) {
            metadataInfoCache.delete(oldest);
        }
    }
    metadataInfoCache.set(filePath, info);
    return info;
}

function extractMetadataInfo(filePath: string): MetadataInfo | null {
    const fileName = path.basename(filePath);

    // Single-file types: classes/MyClass.cls, triggers/MyTrigger.trigger, ...
    const sourceName = fileName.replace(/-meta\.xml$/, '');
    for (const { extension, type } of EXTENSION_TYPES) {
        if (sourceName.endsWith(extension)) {
            return { type, apiName: path.basename(sourceName, extension) };
        }
    }

    // Bundles: lwc/myComponent/*, aura/myComponent/* (any file inside the component folder)
    for (const { folder, type } of BUNDLE_TYPES) {
        const match = filePath.match(new RegExp(`[/\\\\]${folder}[/\\\\]([^/\\\\]+)[/\\\\]`));
        if (match) {
            Logger.debug(`Matched ${type}: ${match[1]}`, 'MetadataUtils.getMetadataInfoFromFilePath');
            return { type, apiName: match[1] };
        }
    }

    return extractSourceFileInfo(filePath.split(/[/\\]/));
}

/** Every other type, by its source-format location: <directory>/.../<name>.<suffix>-meta.xml */
function extractSourceFileInfo(segments: string[]): MetadataInfo | null {
    const fileName = segments.pop() ?? '';

    // Static resources: the content file (or folder) counts as the resource too
    const resources = segments.lastIndexOf('staticresources');
    if (resources >= 0) {
        const entry = segments[resources + 1] ?? fileName.replace(/-meta\.xml$/, '');
        return { type: 'StaticResource', apiName: entry.replace(/\.[^.]*$/, ''), listed: true };
    }

    // Email template and asset file bodies sit next to their -meta.xml file
    const isBody =
        (fileName.endsWith('.email') && segments.includes('email')) ||
        (fileName.endsWith('.asset') && segments.includes('contentassets'));
    const match = isBody ? fileName.match(/^(.+)\.(email|asset)$/) : fileName.match(/^(.+)\.([^.]+)-meta\.xml$/);

    // Documents keep their own extension (logo.png and logo.png-meta.xml)
    const documents = segments.lastIndexOf('documents');
    // Not when the project itself merely sits under a folder called "documents"
    const isDocument =
        documents >= 0 &&
        documents < segments.length - 1 &&
        !segments.slice(documents + 1).some((segment) => METADATA_DIRECTORIES.has(segment));
    if (isDocument) {
        const name = fileName.replace(/(\.document)?-meta\.xml$/, '');
        return folderItem('Document', segments.slice(documents + 1), name);
    }

    if (!match) {
        return null;
    }
    const [, name, suffix] = match;

    for (let index = segments.length - 1; index >= 0; index--) {
        const type = METADATA_TYPES[`${segments[index]}/${suffix}`];
        if (!type) {
            continue;
        }
        const below = segments.slice(index + 1);

        if (type === 'CustomObject') {
            const developerName = name.match(CUSTOM_OBJECT_NAME)?.[1];
            // Standard objects are not CustomObject records in the Tooling API
            return developerName ? { type, apiName: developerName } : { type, apiName: name, listed: true };
        }
        if (segments[index - 2] === 'objects') {
            return { type, apiName: `${segments[index - 1]}.${name}`, listed: true };
        }
        if (FOLDER_TYPES.has(type)) {
            return below.length ? folderItem(type, below, name) : null;
        }
        return { type, apiName: name, listed: true };
    }

    return null;
}

/** An item inside an org folder; `folders` are the directories between the type directory and the file */
function folderItem(type: string, folders: string[], name: string): MetadataInfo {
    return { type, apiName: `${folders.join('/')}/${name}`, folder: folders[folders.length - 1], listed: true };
}

/**
 * Extract metadata type and API name from file path
 * @param filePath The path to the Salesforce file
 * @returns Object containing metadata type and API name or null if not recognized
 */
export function getMetadataInfoFromFilePath(filePath: string): MetadataInfo | null {
    // Quick reject for non-Salesforce file patterns
    if (!isRegularFilePath(filePath)) {
        return null;
    }

    const cached = metadataInfoCache.get(filePath);
    if (cached !== undefined) {
        return cached;
    }

    return remember(filePath, extractMetadataInfo(filePath));
}
