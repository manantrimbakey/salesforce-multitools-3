import type { RewriteMode } from './apexLogRewrite';
import type { StackIndex } from './apexLogStack';

// Node has WebAssembly, but its types only come with the DOM library, which the extension host does not use
declare const WebAssembly: {
    Module: new (bytes: Uint8Array) => CompiledWasm;
    Instance: new (module: CompiledWasm) => { exports: unknown };
};

/** A compiled module. It can be handed to a worker thread as it is. */
export type CompiledWasm = object;

interface Exports {
    memory: { buffer: ArrayBuffer; grow(pages: number): number };
    base(): number;
    rewrite(input: number, length: number, output: number, unindent: number): number;
    index(input: number, length: number, output: number, capacity: number): number;
}

/**
 * Compile once and keep the result: the machine code V8 builds for a module stays with it, so later logs skip that
 * work (it took the indent of a 20 MB log from about 120 ms to 45 ms).
 */
export function compileWasm(bytes: Uint8Array): CompiledWasm {
    return new WebAssembly.Module(bytes);
}

/** The lists of the index, in the order the C code writes them. */
const LISTS = ['start', 'end', 'parent', 'soql', 'soqlEnd', 'dml', 'debugs', 'errors', 'usage', 'limits'] as const;

/** An instance with the log copied into its memory and room for `output(input end)` bytes behind it. */
function load(module: CompiledWasm, log: Buffer, output: (lines: number) => number) {
    const exports = new WebAssembly.Instance(module).exports as Exports;
    const input = exports.base();
    // Aligned for 32 bit numbers
    const after = Math.ceil((input + log.length + 16) / 4) * 4;
    let lines = 1;
    // A native search: looking at every byte in JavaScript costs more than the work itself
    for (const byte of [10, 13]) {
        for (let at = log.indexOf(byte); at >= 0; at = log.indexOf(byte, at + 1)) {
            lines++;
        }
    }
    const missing = after + output(lines) - exports.memory.buffer.byteLength;
    if (missing > 0) {
        exports.memory.grow(Math.ceil(missing / 65536));
    }
    new Uint8Array(exports.memory.buffer).set(log, input);
    return { exports, input, after, lines };
}

/** The WASM `buildStackIndex`, or undefined for a log it cannot hold (absurdly deep nesting). */
export function wasmStackIndex(module: CompiledWasm, log: Buffer): StackIndex | undefined {
    const { exports, input, after, lines } = load(module, log, (count) => LISTS.length * 4 * (count + 1));
    if (exports.index(input, log.length, after, lines) < 0) {
        return undefined;
    }
    const { buffer } = exports.memory;
    const counts = new Int32Array(buffer, after, LISTS.length);
    // Copies: a view would take the whole WASM memory along to the other thread
    const lists = LISTS.map((name, at) => {
        const first = after + 4 * (LISTS.length + at * lines);
        return [name, new Int32Array(buffer, first, counts[at]).slice()];
    });
    return Object.fromEntries(lists) as unknown as StackIndex;
}

/** Run the WASM indent / unindent. Returns the given buffer itself when there is nothing to change. */
export function wasmTransform(module: CompiledWasm, log: Buffer, mode: RewriteMode): Buffer {
    // Indented output can be larger than the input: at most 40 spaces on every line
    const { exports, input, after } = load(module, log, (lines) => log.length + lines * 40);
    const length = exports.rewrite(input, log.length, after, mode === 'unindent' ? 1 : 0);
    return length < 0 ? log : Buffer.from(exports.memory.buffer, after, length);
}
