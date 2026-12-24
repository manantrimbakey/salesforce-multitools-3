import * as assert from 'assert';
import { indentApexLog, isApexLog, unindentApexLog } from '../services/apexLogFormatter';

const at = (event: string) => `10:00:00.0 (1)|${event}`;

/** Indent level of every line. */
const levels = (lines: string[]) =>
    indentApexLog(lines.join('\n'))
        .split('\n')
        .map((line) => line.length - line.trimStart().length);

suite('apexLogFormatter', () => {
    test('nests code units, methods, queries and DML', () => {
        const log = [
            at('EXECUTION_STARTED'),
            at('CODE_UNIT_STARTED|[EXTERNAL]|A'),
            at('METHOD_ENTRY|[1]|01p|A.run()'),
            at('SOQL_EXECUTE_BEGIN|[2]|SELECT Id FROM Account'),
            at('SOQL_EXECUTE_END|[2]|Rows:1'),
            at('USER_DEBUG|[3]|DEBUG|hi'),
            at('METHOD_EXIT|[1]|01p|A.run()'),
            at('CODE_UNIT_FINISHED|A'),
            at('EXECUTION_FINISHED'),
        ];
        assert.deepStrictEqual(levels(log), [0, 1, 2, 3, 3, 3, 2, 1, 0]);
    });

    test('nests duplicate detection and profiling blocks seen in real logs', () => {
        const log = [
            at('DUPLICATE_DETECTION_BEGIN'),
            at('DUPLICATE_DETECTION_RULE_INVOCATION|x'),
            at('DUPLICATE_DETECTION_END'),
            at('CUMULATIVE_PROFILING_BEGIN'),
            at('CUMULATIVE_PROFILING|No profiling information'),
            at('CUMULATIVE_PROFILING_END'),
        ];
        assert.deepStrictEqual(levels(log), [0, 1, 0, 0, 1, 0]);
    });

    test('recovers when an exception skips the inner exits', () => {
        const log = [
            at('CODE_UNIT_STARTED|[EXTERNAL]|A'),
            at('METHOD_ENTRY|[1]|01p|A.outer()'),
            at('METHOD_ENTRY|[2]|01p|A.inner()'),
            at('EXCEPTION_THROWN|[3]|System.MathException'),
            at('METHOD_EXIT|[1]|01p|A.outer()'),
            at('USER_DEBUG|[4]|DEBUG|after'),
        ];
        assert.deepStrictEqual(levels(log), [0, 1, 2, 3, 1, 1]);
    });

    test('closes recursive calls one at a time', () => {
        const entry = at('METHOD_ENTRY|[1]|01p|A.walk(Integer)');
        const exit = at('METHOD_EXIT|[1]|01p|A.walk(Integer)');
        assert.deepStrictEqual(levels([entry, entry, exit, exit]), [0, 1, 1, 0]);
    });

    test('ignores an exit without an entry', () => {
        const log = [at('CODE_UNIT_STARTED|x|A'), at('METHOD_EXIT|[1]|A.cut()'), at('USER_DEBUG|[1]|DEBUG|x')];
        assert.deepStrictEqual(levels(log), [0, 1, 1]);
    });

    test('keeps every line, with continuation lines beside their event', () => {
        const log = [at('CODE_UNIT_STARTED|x|A'), at('USER_DEBUG|[1]|DEBUG|one'), 'two', '', 'three'].join('\r\n');
        const out = indentApexLog(log);
        assert.strictEqual(out.split('\n').length, 5);
        assert.strictEqual(out.split('\n')[2], ' two\r');
        assert.strictEqual(out.split('\n')[3], '\r');
    });

    test('caps the indent of very deep recursion', () => {
        const log = Array.from({ length: 100 }, () => at('METHOD_ENTRY|[1]|01p|A.walk()'));
        assert.strictEqual(Math.max(...levels(log)), 40);
    });

    test('leaves an already indented log as it is', () => {
        const once = indentApexLog(
            [at('EXECUTION_STARTED'), at('CODE_UNIT_STARTED|x|A'), at('USER_DEBUG|[1]|DEBUG|one'), 'two'].join('\n'),
        );
        assert.strictEqual(indentApexLog(once), once);
    });

    test('unindenting gives back the exact original', () => {
        const raw = [
            '62.0 APEX_CODE,FINEST',
            at('EXECUTION_STARTED'),
            at('CODE_UNIT_STARTED|x|A'),
            at('USER_DEBUG|[1]|DEBUG|{'),
            '    "own": "indent"',
            '',
            '  ',
            '}',
            at('CODE_UNIT_FINISHED|A'),
            at('EXECUTION_FINISHED'),
        ].join('\r\n');
        assert.notStrictEqual(indentApexLog(raw), raw);
        assert.strictEqual(unindentApexLog(indentApexLog(raw)), raw);
        assert.strictEqual(unindentApexLog(raw), raw);
    });

    test('recognises Apex logs only', () => {
        assert.strictEqual(isApexLog('62.0 APEX_CODE,FINEST;SYSTEM,DEBUG\n'), true);
        assert.strictEqual(isApexLog(at('EXECUTION_STARTED')), true);
        assert.strictEqual(isApexLog('2026-01-01 12:00:00 INFO server started\n'), false);
    });
});
