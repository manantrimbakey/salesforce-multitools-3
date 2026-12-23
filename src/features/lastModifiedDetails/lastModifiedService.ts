import { Logger } from '../../utils/logger';
import { SFUtils } from '../../utils/sfutils';
import { getMetadataInfoFromFilePath, MetadataInfo } from '../../utils/metadataUtils';
import { findInListing, FoundRecord } from './metadataListing';
import { FormattedLastModifiedInfo } from './lastModifiedTypes';
import { soqlEscape } from '../../utils/validation';

/** Tooling API object and the field holding the component's API name, per metadata type */
const QUERY_TARGETS: Record<string, { sobject: string; nameField: string }> = {
    ApexClass: { sobject: 'ApexClass', nameField: 'Name' },
    ApexTrigger: { sobject: 'ApexTrigger', nameField: 'Name' },
    ApexPage: { sobject: 'ApexPage', nameField: 'Name' },
    ApexComponent: { sobject: 'ApexComponent', nameField: 'Name' },
    LightningComponentBundle: { sobject: 'LightningComponentBundle', nameField: 'DeveloperName' },
    AuraDefinitionBundle: { sobject: 'AuraDefinitionBundle', nameField: 'DeveloperName' },
    CustomObject: { sobject: 'CustomObject', nameField: 'DeveloperName' },
};

interface LastModifiedRecord {
    LastModifiedBy: { Name: string };
    LastModifiedDate: string;
    LastModifiedById: string;
}

/**
 * Result of a lookup: the details, or a plain-language reason why there are none
 */
export type LastModifiedResult = { info: FormattedLastModifiedInfo } | { reason: string };

const NOT_IN_ORG = 'Not found in this org (not deployed yet, deleted, or renamed)';
const NO_DATE = 'Salesforce does not record a last modified date for this item';

async function queryTooling(metadataInfo: MetadataInfo): Promise<FoundRecord | 'missing'> {
    const target = QUERY_TARGETS[metadataInfo.type];
    const connection = await SFUtils.getConnection();
    const query =
        `SELECT LastModifiedBy.Name, LastModifiedDate, LastModifiedById FROM ${target.sobject} ` +
        `WHERE ${target.nameField} = '${soqlEscape(metadataInfo.apiName)}'`;

    Logger.debug(`Executing query: ${query}`, 'LastModifiedService.queryTooling');
    const result = await connection.tooling.query<LastModifiedRecord>(query);

    const record = result.records?.[0];
    return record
        ? {
              lastModifiedByName: record.LastModifiedBy.Name,
              lastModifiedDate: record.LastModifiedDate,
              lastModifiedById: record.LastModifiedById,
          }
        : 'missing';
}

/**
 * Get last modified by and date for a Salesforce source file
 * @param filePath The path to the Salesforce file
 * @param forceRefresh Do not join a call that is already running
 */
export async function getFileLastModifiedInfo(filePath: string, forceRefresh = false): Promise<LastModifiedResult> {
    try {
        const metadataInfo = getMetadataInfoFromFilePath(filePath);
        if (!metadataInfo) {
            return { reason: 'Not a recognized Salesforce file' };
        }

        const found =
            !metadataInfo.listed && QUERY_TARGETS[metadataInfo.type]
                ? await queryTooling(metadataInfo)
                : await findInListing(await SFUtils.getConnection(), metadataInfo, forceRefresh);

        if (found === 'missing') {
            Logger.debug(
                `No metadata found for ${metadataInfo.type}:${metadataInfo.apiName}`,
                'LastModifiedService.getFileLastModifiedInfo',
            );
            return { reason: NOT_IN_ORG };
        }
        if (found === 'undated') {
            return { reason: NO_DATE };
        }

        return {
            info: {
                lastModifiedBy: found.lastModifiedByName,
                lastModifiedDate: found.lastModifiedDate, // Keep the ISO date string for storage and comparison
                lastModifiedById: found.lastModifiedById,
                formattedDate: new Date(found.lastModifiedDate).toLocaleString(), // Human-readable, local format
            },
        };
    } catch (error) {
        Logger.error('Error getting file last modified info:', 'LastModifiedService.getFileLastModifiedInfo', error);
        throw error;
    }
}
