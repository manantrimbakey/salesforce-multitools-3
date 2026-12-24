import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { rewriteInWorker } from '../services/apexLogWorkerClient';

const LOG = ['10:00:00.0 (1)|EXECUTION_STARTED', '10:00:00.0 (2)|USER_DEBUG|[1]|DEBUG|x'].join('\n');
const SCRIPT = path.join(__dirname, '../services/apexLogWorker.js');

suite('apexLogWorkerClient', () => {
    let folder = '';
    setup(() => (folder = fs.mkdtempSync(path.join(os.tmpdir(), 'apexworker-'))));
    teardown(() => fs.rmSync(folder, { recursive: true, force: true }));

    test('rewrites several logs at the same time', async () => {
        const files = ['a.log', 'b.log', 'c.log'].map((name) => path.join(folder, name));
        files.forEach((file) => fs.writeFileSync(file, LOG));
        const results = await Promise.all(files.map((file) => rewriteInWorker(SCRIPT, file, 'indent', 10000)));
        assert.ok(results.every((result) => result.indented && result.tempPath));
    });

    test('rejects a failure and a silent worker', async () => {
        await assert.rejects(rewriteInWorker(SCRIPT, path.join(folder, 'gone.log'), 'indent', 10000), /ENOENT/);
        const silent = path.join(folder, 'silent.js');
        fs.writeFileSync(silent, 'setInterval(() => undefined, 1000);');
        await assert.rejects(rewriteInWorker(silent, 'x.log', 'indent', 200), /no answer/);
    });
});
