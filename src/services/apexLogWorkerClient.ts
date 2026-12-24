import { Worker } from 'worker_threads';
import type { RewriteMode, RewriteResult } from './apexLogRewrite';
import type { CompiledWasm } from './apexLogWasm';
import type { LogTask } from './apexLogWorker';

/** Run one task in its own worker thread. Rejects when it fails or stays silent. */
export function runLogWorker<T>(script: string, task: LogTask, timeoutMs: number): Promise<T> {
    return new Promise((resolve, reject) => {
        // No execArgv: a worker inherits the host's flags, and under F5 `--inspect-brk` would make it wait for a
        // debugger before running
        const worker = new Worker(script, { workerData: task, execArgv: [] });
        const timeout = setTimeout(() => {
            void worker.terminate();
            reject(new Error(`no answer after ${timeoutMs} ms`));
        }, timeoutMs);
        const settle = (finish: () => void) => {
            clearTimeout(timeout);
            finish();
        };
        worker.once('message', (result: T) => settle(() => resolve(result)));
        worker.once('error', (error) => settle(() => reject(error)));
        // Does nothing after a result; covers a worker that died without one (e.g. out of memory)
        worker.once('exit', (code) => settle(() => reject(new Error(`Log worker stopped with code ${code}`))));
    });
}

export function rewriteInWorker(
    script: string,
    filePath: string,
    mode: RewriteMode,
    timeoutMs: number,
    wasm?: CompiledWasm,
): Promise<RewriteResult> {
    return runLogWorker(script, { task: 'rewrite', filePath, mode, wasm }, timeoutMs);
}
