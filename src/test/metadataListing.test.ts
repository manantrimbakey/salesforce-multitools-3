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
            list: async (queries: Query[]) => {
                calls.push(queries.map((query) => query.type).join());
                const found = queries.flatMap((query) => data[query.type] ?? []);
                return found.length === 1 ? found[0] : found;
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

    test('dates a custom metadata record by its SystemModstamp, listing again only when it moves', async () => {
        const { connection, calls } = fakeConnection({ CustomMetadata: item('T.One', '1970-01-01T00:00:00.000Z') });
        const info = { type: 'CustomMetadata', apiName: 'T.One', listed: true };
        const queries: string[] = [];
        let stamp = '2026-01-01T00:00:00.000+0000';
        Object.assign(connection, {
            query: async (soql: string) => {
                queries.push(soql);
                return { records: [{ SystemModstamp: stamp }] };
            },
        });
        const date = async () => {
            const found = await findInListing(connection, info, false);
            return typeof found === 'object' ? found.lastModifiedDate : found;
        };
        assert.strictEqual(await date(), stamp);
        assert.strictEqual(queries[0], "SELECT SystemModstamp FROM T__mdt WHERE QualifiedApiName = 'One'");
        assert.strictEqual(await date(), stamp);
        assert.strictEqual(calls.length, 1);

        stamp = '2026-02-01T00:00:00.000+0000';
        assert.strictEqual(await date(), stamp);
        assert.strictEqual(calls.length, 2);
    });

    test('calls a custom metadata record undated without access to it', async () => {
        const { connection } = fakeConnection({ CustomMetadata: item('T.One', '1970-01-01T00:00:00.000Z') });
        Object.assign(connection, {
            query: async () => {
                throw new Error('INSUFFICIENT_ACCESS');
            },
        });
        const info = { type: 'CustomMetadata', apiName: 'T.One', listed: true };
        assert.strictEqual(await findInListing(connection, info, false), 'undated');
    });

    test('asks the org on every refresh, sharing only calls made at the same moment', async () => {
        const { connection, calls } = fakeConnection({ Flow: [item('F', '2026-01-01T00:00:00Z')] });
        const info = { type: 'Flow', apiName: 'F', listed: true };
        const find = (force: boolean) => findInListing(connection, info, force);
        await Promise.all([find(false), find(false)]);
        assert.strictEqual(calls.length, 1);
        await find(false);
        assert.strictEqual(calls.length, 2);
        await Promise.all([find(false), find(true)]);
        assert.strictEqual(calls.length, 4);
    });

    test('lists the rule types of a container file three to a call', async () => {
        const { connection, calls } = fakeConnection({});
        await findInListing(connection, { type: 'Workflow', apiName: 'Case', listed: true }, false);
        assert.deepStrictEqual(
            calls.map((call) => call.split(',').length),
            [3, 3, 1],
        );
    });
});
