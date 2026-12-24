import * as assert from 'assert';
import * as fs from 'fs';
import { indentBytes, unindentBytes } from '../services/apexLogFormatter';
import { compileWasm, wasmTransform } from '../services/apexLogWasm';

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
        for (let run = 0; run < 3000; run++) {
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
});
