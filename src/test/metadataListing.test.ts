import * as assert from 'assert';
import { findInListing } from '../features/lastModifiedDetails/metadataListing';

type Query = { type: string; folder?: string };

const item = (fullName: string, lastModifiedDate: string) => ({
    fullName,
    lastModifiedDate,
    lastModifiedByName: 'User',
    lastModifiedById: '005000000000001',
});

function fakeConnection(data: Record<string, unknown>) {
    const calls: string[] = [];
    const connection = {
        metadata: {
            list: async ([query]: Query[]) => {
                calls.push(query.type);
                return data[query.type];
            },
        },
    } as unknown as Parameters<typeof findInListing>[0];
    return { connection, calls };
}

suite('metadataListing', () => {
    test('finds an item, accepting a single object result and encoded names', async () => {
        const { connection } = fakeConnection({ Layout: item('A-B %28x%29 Layout', '2026-01-02T00:00:00Z') });
        const found = await findInListing(
            connection,
            { type: 'Layout', apiName: 'A-B (x) Layout', listed: true },
            false,
        );
        assert.strictEqual(typeof found === 'object' && found.lastModifiedByName, 'User');
    });

    test('tells a missing item from one without a date', async () => {
        const { connection } = fakeConnection({ Settings: [item('Case', '1970-01-01T00:00:00.000Z')] });
        assert.strictEqual(
            await findInListing(connection, { type: 'Settings', apiName: 'Case', listed: true }, false),
            'undated',
        );
        assert.strictEqual(
            await findInListing(connection, { type: 'Settings', apiName: 'Nope', listed: true }, false),
            'missing',
        );
        assert.strictEqual(
            await findInListing(connection, { type: 'Flow', apiName: 'Nope', listed: true }, false),
            'missing',
        );
    });

    test('treats unlisted standard fields and empty rule files as undated', async () => {
        const { connection } = fakeConnection({});
        const find = (type: string, apiName: string) =>
            findInListing(connection, { type, apiName, listed: true }, false);
        assert.strictEqual(await find('CustomField', 'Account.AccountNumber'), 'undated');
        assert.strictEqual(await find('CustomField', 'Account.Gone__c'), 'missing');
        assert.strictEqual(await find('SharingRules', 'Case'), 'undated');
    });

    test('reports the newest rule of a container file, for that object only', async () => {
        const { connection } = fakeConnection({
            WorkflowRule: [item('Case.Old', '2025-01-01T00:00:00Z'), item('Lead.Newest', '2027-01-01T00:00:00Z')],
            WorkflowAlert: item('Case.New', '2026-01-01T00:00:00Z'),
        });
        const found = await findInListing(connection, { type: 'Workflow', apiName: 'Case', listed: true }, false);
        assert.strictEqual(typeof found === 'object' && found.lastModifiedDate, '2026-01-01T00:00:00Z');
    });

    test('dates a custom metadata record by its SystemModstamp, or calls it undated without access', async () => {
        const { connection } = fakeConnection({ CustomMetadata: item('T.One', '1970-01-01T00:00:00.000Z') });
        const info = { type: 'CustomMetadata', apiName: 'T.One', listed: true };
        const queries: string[] = [];
        Object.assign(connection, {
            query: async (soql: string) => {
                queries.push(soql);
                return { records: [{ SystemModstamp: '2026-01-01T00:00:00.000+0000' }] };
            },
        });
        const found = await findInListing(connection, info, false);
        assert.strictEqual(typeof found === 'object' && found.lastModifiedDate, '2026-01-01T00:00:00.000+0000');
        assert.strictEqual(queries[0], "SELECT SystemModstamp FROM T__mdt WHERE QualifiedApiName = 'One'");

        Object.assign(connection, {
            query: async () => {
                throw new Error('INSUFFICIENT_ACCESS');
            },
        });
        assert.strictEqual(await findInListing(connection, info, false), 'undated');
    });

    test('reuses a listing until a refresh is forced', async () => {
        const { connection, calls } = fakeConnection({ Flow: [item('F', '2026-01-01T00:00:00Z')] });
        const info = { type: 'Flow', apiName: 'F', listed: true };
        await findInListing(connection, info, false);
        await findInListing(connection, info, false);
        assert.strictEqual(calls.length, 1);
        await findInListing(connection, info, true);
        assert.strictEqual(calls.length, 2);
    });
});
