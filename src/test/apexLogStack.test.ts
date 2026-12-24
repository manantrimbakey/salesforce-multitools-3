import * as assert from 'assert';
import { addIndentNote, indentApexLog, indentBytes } from '../services/apexLogFormatter';
import { buildStackIndex, shiftIndex, countUntil, describeLine, stackAt } from '../services/apexLogStack';

const at = (event: string) => `10:00:00.0 (1)|${event}`;
const LOG = [
    '62.0 APEX_CODE,FINE',
    at('EXECUTION_STARTED'), // 1
    at('CODE_UNIT_STARTED|[EXTERNAL]|01q5g000001abcD|Trigger'), // 2
    at('METHOD_ENTRY|[3]|01p5g000001abcD|Outer.run()'), // 3
    at('METHOD_ENTRY|[9]|01p5g000001abcD|Inner.run()'), // 4
    at('USER_DEBUG|[10]|DEBUG|first'), // 5
    'second line of the message', // 6
    at('METHOD_EXIT|[9]|01p5g000001abcD|Inner.run()'), // 7
    at('USER_DEBUG|[11]|DEBUG|after'), // 8
    at('METHOD_EXIT|[3]|01p5g000001abcD|Outer.run()'), // 9
    at('CODE_UNIT_FINISHED|Trigger'), // 10
    at('EXECUTION_FINISHED'), // 11
    at('USER_INFO|outside'), // 12
];

suite('apexLogStack', () => {
    const path = (log: string[], line: number) => stackAt(buildStackIndex(Buffer.from(log.join('\n'))), line);

    test('gives the blocks around a line, outermost first', () => {
        assert.deepStrictEqual(path(LOG, 6), [1, 2, 3, 4]);
        assert.deepStrictEqual(path(LOG, 7), [1, 2, 3, 4]);
        assert.deepStrictEqual(path(LOG, 8), [1, 2, 3]);
        assert.deepStrictEqual(path(LOG, 3), [1, 2, 3]);
        assert.deepStrictEqual(path(LOG, 12), []);
        assert.deepStrictEqual(path(LOG, 0), []);
    });

    test('is the same for an indented log', () => {
        assert.deepStrictEqual(path(indentApexLog(LOG.join('\n')).split('\n'), 6), [1, 2, 3, 4]);
    });

    test('ends a block that never logged its exit, and keeps the rest of a cut log open', () => {
        const noExit = LOG.filter((_, line) => line !== 7);
        assert.deepStrictEqual(path(noExit, 7), [1, 2, 3, 4]);
        assert.deepStrictEqual(path(noExit, 9), [1, 2]);
        assert.deepStrictEqual(path(LOG.slice(0, 6), 5), [1, 2, 3, 4]);
    });

    test('keeps every level of deep recursion', () => {
        const deep = Array.from({ length: 60 }, () => at('METHOD_ENTRY|[1]|01p5g000001abcD|A.a()'));
        assert.strictEqual(path(deep, 59).length, 60);
    });

    test('counts a lone carriage return as a line, like the editor', () => {
        const log = [
            at('EXECUTION_STARTED'),
            'a\rb',
            at('METHOD_ENTRY|[1]|01p5g000001abcD|A.a()'),
            at('USER_DEBUG|[2]|x'),
        ];
        assert.deepStrictEqual(path(log, 4), [0, 3]);
    });

    test('counts the queries and DML run up to a line', () => {
        const log = [
            at('EXECUTION_STARTED'),
            at('SOQL_EXECUTE_BEGIN|[4]|Aggregations:0|SELECT Id FROM Account'),
            at('SOQL_EXECUTE_END|[4]|Rows:1'),
            at('DML_BEGIN|[5]|Op:Insert|Type:Task|Rows:2'),
            at('DML_END|[5]'),
            at('SOQL_EXECUTE_BEGIN|[6]|Aggregations:0|SELECT Id FROM Contact'),
        ];
        const { soql, dml } = buildStackIndex(Buffer.from(log.join('\n')));
        assert.deepStrictEqual([countUntil(soql, 0), countUntil(soql, 1), countUntil(soql, 5)], [0, 1, 2]);
        assert.deepStrictEqual([countUntil(dml, 2), countUntil(dml, 3)], [0, 1]);
        assert.strictEqual(describeLine(log[1], 1)?.label, 'SELECT Id FROM Account');
    });

    test('reads variables, limits and heap lines as sentences', () => {
        const label = (event: string) => describeLine(at(event), 0)?.label;
        assert.strictEqual(label('VARIABLE_ASSIGNMENT|[1]|this|{}|0x1695a560'), 'this = {}');
        assert.strictEqual(label('VARIABLE_ASSIGNMENT|[19]|found|[[]]|0x38533818'), 'found = [[]]');
        assert.strictEqual(label('VARIABLE_ASSIGNMENT|[EXTERNAL]|text|"a|b"'), 'text = "a|b"');
        assert.strictEqual(label('VARIABLE_ASSIGNMENT|[2]|list|[1]'), 'list = [1]');
        assert.strictEqual(
            label('VARIABLE_SCOPE_BEGIN|[1]|this|CompareTestTrigger|true|false'),
            'CompareTestTrigger this',
        );
        assert.strictEqual(label('LIMIT_USAGE|[19]|SOSL|1|20'), 'SOSL 1 of 20');
        assert.strictEqual(label('HEAP_ALLOCATE|[19]|Bytes:8'), '8 bytes');
    });

    test('describes a line without ids and source line brackets', () => {
        assert.deepStrictEqual(describeLine(LOG[2], 2), {
            line: 2,
            event: 'CODE_UNIT_STARTED',
            label: 'Trigger',
            apexLine: undefined,
        });
        assert.strictEqual(describeLine(LOG[3], 3)?.apexLine, 3);
        assert.strictEqual(describeLine(LOG[3], 3)?.label, 'Outer.run()');
        assert.strictEqual(describeLine(LOG[5], 5)?.label, 'first');
        assert.strictEqual(describeLine(LOG[6], 6), undefined);
    });

    test('moves with the note that indenting adds and unindenting removes, like a new index', () => {
        let seed = 5;
        const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
        const events = [
            'CODE_UNIT_STARTED',
            'CODE_UNIT_FINISHED',
            'METHOD_ENTRY',
            'METHOD_EXIT',
            'SOQL_EXECUTE_BEGIN',
            'SOQL_EXECUTE_END',
            'DML_BEGIN',
            'DML_END',
            'USER_DEBUG',
            'EXCEPTION_THROWN',
            'LIMIT_USAGE',
            'LIMIT_USAGE_FOR_NS',
        ];
        for (let run = 0; run < 2000; run++) {
            const lines = Array.from({ length: random(50) }, () =>
                random(8)
                    ? `10:00:00.0 (${random(999)})|${events[random(events.length)]}|[1]|n${random(3)}`
                    : ['', 'text | here', 'a\rb'][random(3)],
            );
            const newline = random(2) ? '\n' : '\r\n';
            const raw = Buffer.from(
                ['62.0 APEX_CODE,FINE;DB,INFO', ...lines].join(newline) + (random(2) ? newline : ''),
            );
            const indented = addIndentNote(indentBytes(raw));
            assert.deepStrictEqual(shiftIndex(buildStackIndex(raw), 1, 1), buildStackIndex(indented), `indent ${run}`);
            assert.deepStrictEqual(
                shiftIndex(buildStackIndex(indented), 1, -1),
                buildStackIndex(raw),
                `unindent ${run}`,
            );
        }
    });
});
