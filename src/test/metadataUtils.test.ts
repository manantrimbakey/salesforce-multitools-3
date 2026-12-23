import * as assert from 'assert';
import { getMetadataInfoFromFilePath } from '../utils/metadataUtils';
import {
    getComponentFolder,
    getComponentName,
    getComponentType,
    ComponentType,
} from '../features/componentFileSwitcher/componentFileSwitcherUtils';

suite('metadataUtils', () => {
    test('recognizes single-file metadata by extension', () => {
        assert.deepStrictEqual(getMetadataInfoFromFilePath('/p/classes/MyClass.cls'), {
            type: 'ApexClass',
            apiName: 'MyClass',
        });
        assert.deepStrictEqual(getMetadataInfoFromFilePath('/p/triggers/T.trigger'), {
            type: 'ApexTrigger',
            apiName: 'T',
        });
        assert.deepStrictEqual(getMetadataInfoFromFilePath('/p/pages/P.page'), { type: 'ApexPage', apiName: 'P' });
    });

    test('uses the bundle folder name for LWC and Aura files', () => {
        assert.deepStrictEqual(getMetadataInfoFromFilePath('/p/lwc/myCmp/myCmp.js'), {
            type: 'LightningComponentBundle',
            apiName: 'myCmp',
        });
        assert.deepStrictEqual(getMetadataInfoFromFilePath('C:\\p\\aura\\MyAura\\MyAuraController.js'), {
            type: 'AuraDefinitionBundle',
            apiName: 'MyAura',
        });
    });

    test('maps custom objects to their DeveloperName and lists standard objects', () => {
        assert.deepStrictEqual(getMetadataInfoFromFilePath('/p/objects/Invoice__c/Invoice__c.object-meta.xml'), {
            type: 'CustomObject',
            apiName: 'Invoice',
        });
        assert.deepStrictEqual(
            getMetadataInfoFromFilePath('/p/objects/ns__Invoice__c/ns__Invoice__c.object-meta.xml'),
            { type: 'CustomObject', apiName: 'Invoice' },
        );
        assert.deepStrictEqual(getMetadataInfoFromFilePath('/p/objects/Account/Account.object-meta.xml'), {
            type: 'CustomObject',
            apiName: 'Account',
            listed: true,
        });
    });

    test('recognizes other metadata by directory and suffix', () => {
        const cases: [string, string, string][] = [
            ['/p/flows/My_Flow.flow-meta.xml', 'Flow', 'My_Flow'],
            ['/p/permissionsets/PS.permissionset-meta.xml', 'PermissionSet', 'PS'],
            ['/p/objects/Account/fields/F__c.field-meta.xml', 'CustomField', 'Account.F__c'],
            ['C:\\p\\objects\\A__c\\listViews\\All.listView-meta.xml', 'ListView', 'A__c.All'],
            ['/p/customMetadata/Type.Record.md-meta.xml', 'CustomMetadata', 'Type.Record'],
            ['/p/staticresources/lib/js/app.js', 'StaticResource', 'lib'],
            ['/p/staticresources/logo.png', 'StaticResource', 'logo'],
            ['/p/staticresources/logo.resource-meta.xml', 'StaticResource', 'logo'],
            ['/p/workflows/Case.workflow-meta.xml', 'Workflow', 'Case'],
            ['/p/contentassets/logo.asset', 'ContentAsset', 'logo'],
        ];
        for (const [file, type, apiName] of cases) {
            assert.deepStrictEqual(getMetadataInfoFromFilePath(file), { type, apiName, listed: true }, file);
        }
        // Classes keep the Tooling lookup, from the body or its meta file
        assert.deepStrictEqual(getMetadataInfoFromFilePath('/p/classes/A.cls-meta.xml'), {
            type: 'ApexClass',
            apiName: 'A',
        });
    });

    test('keeps the folder of reports, email templates and documents', () => {
        assert.deepStrictEqual(getMetadataInfoFromFilePath('/p/reports/Sales/Q1.report-meta.xml'), {
            type: 'Report',
            apiName: 'Sales/Q1',
            folder: 'Sales',
            listed: true,
        });
        assert.deepStrictEqual(getMetadataInfoFromFilePath('/p/email/unfiled$public/Hi.email'), {
            type: 'EmailTemplate',
            apiName: 'unfiled$public/Hi',
            folder: 'unfiled$public',
            listed: true,
        });
        assert.deepStrictEqual(getMetadataInfoFromFilePath('/p/documents/Brand/logo.png-meta.xml'), {
            type: 'Document',
            apiName: 'Brand/logo.png',
            folder: 'Brand',
            listed: true,
        });
    });

    test('recognizes a document from its content file, and not the folder file', () => {
        assert.deepStrictEqual(getMetadataInfoFromFilePath('/p/documents/Brand/logo.png'), {
            type: 'Document',
            apiName: 'Brand/logo.png',
            folder: 'Brand',
            listed: true,
        });
        assert.notStrictEqual(
            getMetadataInfoFromFilePath('/p/documents/Brand.documentFolder-meta.xml')?.type,
            'Document',
        );
    });

    test('a project stored under a "documents" folder keeps its real types', () => {
        assert.deepStrictEqual(getMetadataInfoFromFilePath('/h/documents/proj/force-app/flows/F.flow-meta.xml'), {
            type: 'Flow',
            apiName: 'F',
            listed: true,
        });
    });

    test('returns null for unrelated files', () => {
        for (const file of ['/p/README.md', '/p/docs/notes.md-meta.xml', '/p/flows/readme.txt', '/p/x.settings']) {
            assert.strictEqual(getMetadataInfoFromFilePath(file), null, file);
        }
    });
});

suite('componentFileSwitcherUtils', () => {
    test('component folder is the bundle root even for files in subfolders', () => {
        assert.strictEqual(getComponentFolder('/p/lwc/foo/foo.js'), '/p/lwc/foo');
        assert.strictEqual(getComponentFolder('/p/lwc/foo/__tests__/foo.test.js'), '/p/lwc/foo');
        assert.strictEqual(getComponentFolder('C:\\p\\aura\\Bar\\sub\\x.js'), 'C:\\p\\aura\\Bar');
    });

    test('resolves name and type', () => {
        assert.strictEqual(getComponentName('/p/lwc/foo/foo.html'), 'foo');
        assert.strictEqual(getComponentType('/p/lwc/foo/foo.html'), ComponentType.LWC);
        assert.strictEqual(getComponentType('/p/aura/Bar/Bar.cmp'), ComponentType.AURA);
        assert.strictEqual(getComponentType('/p/classes/A.cls'), ComponentType.UNKNOWN);
        assert.strictEqual(getComponentFolder('/p/classes/A.cls'), null);
    });
});
