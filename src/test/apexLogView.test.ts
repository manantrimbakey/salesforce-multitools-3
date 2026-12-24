import * as assert from 'assert';
import { buildStackIndex } from '../services/apexLogStack';
import { buildView, debugLines, debugRows, DEFAULT_SCOPES, sourceTarget } from '../services/apexLogView';

const at = (event: string) => `10:00:00.0 (1)|${event}`;
const LOG = [
    at('EXECUTION_STARTED'), // 0
    at('CODE_UNIT_STARTED|[EXTERNAL]|01q5g000001abcD|AccTrigger on Account trigger event BeforeInsert'), // 1
    at('METHOD_ENTRY|[3]|01p5g000001abcD|ns.Handler.run(List<Account>)'), // 2
    at('SOQL_EXECUTE_BEGIN|[7]|Aggregations:0|SELECT Id FROM Account'), // 3
    at('SOQL_EXECUTE_END|[7]|Rows:2'), // 4
    at('LIMIT_USAGE|[7]|SOQL|1|100'), // 5
    at('SOQL_EXECUTE_BEGIN|[7]|Aggregations:0|SELECT Id FROM Account'), // 6
    at('SOQL_EXECUTE_END|[7]|Rows:3'), // 7
    at('LIMIT_USAGE|[7]|SOQL|2|100'), // 8
    at('USER_DEBUG|[8]|DEBUG|first'), // 9
    'Needle on the second line', // 10
    at('USER_DEBUG|[9]|DEBUG|other'), // 11
    at('EXCEPTION_THROWN|[10]|System.DmlException: no'), // 12
    at('METHOD_EXIT|[3]|01p5g000001abcD|ns.Handler.run(List<Account>)'), // 13
    at('CODE_UNIT_FINISHED|AccTrigger'), // 14
    at('LIMIT_USAGE_FOR_NS|(default)|'), // 15
    '  Number of SOQL queries: 4 out of 100', // 16
    '  Number of DML statements: 0 out of 150', // 17
    at('EXECUTION_FINISHED'), // 18
];
const text = (lines: string[]) => ({ lineCount: lines.length, lineAt: (line: number) => ({ text: lines[line] }) });
const index = (lines: string[]) => buildStackIndex(Buffer.from(lines.join('\n')));

suite('apexLogView', () => {
    const view = (cursor: number) => buildView(text(LOG), index(LOG), cursor);

    test('lists queries with their rows and flags repeated ones', () => {
        const { soql, repeated } = view(9);
        assert.deepStrictEqual(
            soql.items.map((row) => row.rows),
            [2, 3],
        );
        assert.deepStrictEqual(repeated, [{ query: 'SELECT Id FROM Account', times: 2, rows: 5, line: 6 }]);
        assert.deepStrictEqual(view(4).repeated, []);
    });

    test('covers the whole log or stops at the cursor, section by section', () => {
        const scoped = (cursor: number, scopes: Partial<typeof DEFAULT_SCOPES>) =>
            buildView(text(LOG), index(LOG), cursor, { ...DEFAULT_SCOPES, ...scopes });
        const soql = scoped(0, { soql: true });
        assert.deepStrictEqual([soql.soql.total, soql.repeated.length, soql.errors.total], [2, 0, 1]);
        assert.strictEqual(scoped(0, { repeated: true }).repeated[0].times, 2);
        assert.strictEqual(scoped(0, { errors: false }).errors.total, 0);
        assert.strictEqual(debugLines(text(LOG), index(LOG), '', 10).length, 1);
    });

    test('lists and searches every debug statement of the log, all lines of a message', () => {
        const built = index(LOG);
        const debugs = (search?: string) => [...debugLines(text(LOG), built, search)];
        assert.deepStrictEqual(debugs(), [9, 11]);
        assert.deepStrictEqual(debugs('NEEDLE'), [9]);
        assert.deepStrictEqual(debugs('other'), [11]);
        assert.deepStrictEqual(debugs('debug'), []);
        const rows = debugRows(text(LOG), built, debugLines(text(LOG), built), 1, 200);
        assert.deepStrictEqual(
            rows.map((row) => row.line),
            [11],
        );
    });

    test('counts repeated queries the same on every move of the cursor', () => {
        const built = index(LOG);
        const repeats = (cursor: number) => buildView(text(LOG), built, cursor).repeated.map((found) => found.times);
        assert.deepStrictEqual([repeats(9), repeats(4), repeats(6), repeats(9)], [[2], [], [2], [2]]);
    });

    test('shows used limits, at the line and at the end', () => {
        assert.deepStrictEqual(view(6).limits, [
            { namespace: '(default)', name: 'SOQL queries', used: 4, allowed: 100, atLine: 1 },
        ]);
    });

    test('points a method at itself and a statement at the code running it', () => {
        const target = (line: number) => sourceTarget(text(LOG), index(LOG), line);
        assert.deepStrictEqual(target(1), { names: ['AccTrigger'], extension: 'trigger' });
        assert.deepStrictEqual(target(2), { names: ['ns', 'Handler'], extension: 'cls', method: 'run' });
        assert.deepStrictEqual(target(9), { names: ['ns', 'Handler'], extension: 'cls', line: 8 });
        assert.strictEqual(target(0), undefined);
    });

    test('has no source for anonymous Apex', () => {
        const log = [at('CODE_UNIT_STARTED|[EXTERNAL]|execute_anonymous_apex'), at('USER_DEBUG|[1]|DEBUG|x')];
        assert.strictEqual(sourceTarget(text(log), index(log), 1), undefined);
    });
});
