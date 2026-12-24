import type { RewriteMode } from './apexLogRewrite';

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
}

/**
 * Compile once and keep the result: the machine code V8 builds for a module stays with it, so later logs skip that
 * work (it took the indent of a 20 MB log from about 120 ms to 45 ms).
 */
export function compileWasm(bytes: Uint8Array): CompiledWasm {
    return new WebAssembly.Module(bytes);
}

/** Run the WASM indent / unindent. Returns the given buffer itself when there is nothing to change. */
export function wasmTransform(module: CompiledWasm, log: Buffer, mode: RewriteMode): Buffer {
    const exports = new WebAssembly.Instance(module).exports as Exports;
    const input = exports.base();
    const output = input + log.length + 16;
    // Indented output can be larger than the input: at most 40 spaces on every line
    let lines = 1;
    // A native search: looking at every byte in JavaScript costs more than the indent itself
    for (let at = log.indexOf(10); at >= 0; at = log.indexOf(10, at + 1)) {
        lines++;
    }
    const needed = output + log.length + lines * 40;
    const missing = needed - exports.memory.buffer.byteLength;
    if (missing > 0) {
        exports.memory.grow(Math.ceil(missing / 65536));
    }
    new Uint8Array(exports.memory.buffer).set(log, input);
    const length = exports.rewrite(input, log.length, output, mode === 'unindent' ? 1 : 0);
    return length < 0 ? log : Buffer.from(exports.memory.buffer, output, length);
}
