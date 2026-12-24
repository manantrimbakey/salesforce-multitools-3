import * as assert from 'assert';
import * as fs from 'fs';
import { indentBytes, unindentBytes } from '../services/apexLogFormatter';
import { buildStackIndex } from '../services/apexLogStack';
import { compileWasm, wasmStackIndex, wasmTransform } from '../services/apexLogWasm';

/** Few enough to stay within the 2 s a test has inside VS Code, where every run is much slower than in plain Node. */
const RUNS = 300;

suite('apexLogWasm', () => {
    // Tests run from the repository root
    const wasm = compileWasm(fs.readFileSync('wasm/apexlog.wasm'));

    test('matches the JavaScript formatter on random logs', () => {
        let seed = 7;
        const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
        const events = [
            'CODE_UNIT_STARTED',
            'CODE_UNIT_FINISHED',
            'METHOD_ENTRY',
            'METHOD_EXIT',
            'DML_BEGIN',
            'DML_END',
            'USER_DEBUG',
            'METHOD_ENTRYX',
        ];
        for (let run = 0; run < RUNS; run++) {
            const lines = Array.from({ length: random(40) }, () => {
                const kind = random(10);
                if (kind < 3) {
                    return ['', '  text | here', '   '][kind];
                }
                const fields = random(5) ? `|[1]|n${random(3)}` : '';
                return `10:00:0${random(9)}.${random(99)} (${random(999)})|${events[random(events.length)]}${fields}`;
            });
            const raw = Buffer.from(lines.join(random(2) ? '\n' : '\r\n') + (random(2) ? '\n' : ''));
            const indented = indentBytes(raw);
            assert.ok(wasmTransform(wasm, raw, 'indent').equals(indented), `indent, run ${run}`);
            assert.ok(wasmTransform(wasm, indented, 'indent').equals(indented), `indent twice, run ${run}`);
            assert.ok(wasmTransform(wasm, indented, 'unindent').equals(unindentBytes(indented)), `unindent ${run}`);
            assert.ok(wasmTransform(wasm, raw, 'unindent').equals(raw), `unindent raw, run ${run}`);
        }
    });

    test('indexes random logs like JavaScript does', () => {
        let seed = 11;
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
            'FATAL_ERROR',
            'FLOW_ELEMENT_ERROR',
            'VALIDATION_FAIL',
            'LIMIT_USAGE',
            'LIMIT_USAGE_FOR_NS',
            'DML_BEGINX',
        ];
        const other = ['', '  text | here', '   ', 'a\rb', '\r', ':1 (2)|DML_BEGIN', 'x'.repeat(40) + '\r'];
        for (let run = 0; run < RUNS; run++) {
            const lines = Array.from({ length: random(60) }, () => {
                if (random(10) < 2) {
                    return other[random(other.length)];
                }
                const fields = random(5) ? `|[1]|n${random(3)}` : '';
                const indent = ' '.repeat(random(3));
                return `${indent}10:00:0${random(9)}.${random(99)} (${random(999)})|${events[random(events.length)]}${fields}`;
            });
            const log = Buffer.from(lines.join(random(2) ? '\n' : '\r\n') + ['', '\n', '\r'][random(3)]);
            assert.deepStrictEqual(wasmStackIndex(wasm, log), buildStackIndex(log), `run ${run}`);
        }
    });
});
