/**
 * Entry point of the worker thread that indents / unindents a log, so a 20 MB file does not block the extension host.
 * Built into `dist/apexLogWorker.js`.
 */
import { parentPort, workerData } from 'worker_threads';
import { prepareRewrite, RewriteMode } from './apexLogRewrite';
import { CompiledWasm, wasmTransform } from './apexLogWasm';

const { filePath, mode, wasm } = workerData as { filePath: string; mode: RewriteMode; wasm?: CompiledWasm };
// Without a module the JavaScript formatter is used
const transform = wasm ? (log: Buffer) => wasmTransform(wasm, log, mode) : undefined;

// A rejection ends the worker with an `error` event, which the host reports
void prepareRewrite(filePath, mode, transform).then((result) => parentPort?.postMessage(result));
