/**
 * Entry point of the worker thread that does the heavy work on a log, so a 20 MB file does not block the extension
 * host. Built into `dist/apexLogWorker.js`.
 */
import * as fs from 'fs';
import { parentPort, workerData } from 'worker_threads';
import { prepareRewrite, RewriteMode } from './apexLogRewrite';
import { buildStackIndex } from './apexLogStack';
import { CompiledWasm, wasmStackIndex, wasmTransform } from './apexLogWasm';

export type LogTask =
    | { task: 'rewrite'; filePath: string; mode: RewriteMode; wasm?: CompiledWasm }
    | { task: 'stack'; filePath: string; wasm?: CompiledWasm };

async function run(job: LogTask): Promise<unknown> {
    if (job.task === 'stack') {
        const log = await fs.promises.readFile(job.filePath);
        try {
            const index = job.wasm && wasmStackIndex(job.wasm, log);
            if (index) {
                return index;
            }
        } catch {
            // JavaScript takes over, like for the indent
        }
        return buildStackIndex(log);
    }
    const { filePath, mode, wasm } = job;
    // Without a module the JavaScript formatter is used
    return prepareRewrite(filePath, mode, wasm ? (log) => wasmTransform(wasm, log, mode) : undefined);
}

// A rejection ends the worker with an `error` event, which the host reports
void run(workerData as LogTask).then((result) => parentPort?.postMessage(result));
