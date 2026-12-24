import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { INDENT_NOTE } from '../services/apexLogFormatter';
import { prepareRewrite } from '../services/apexLogRewrite';

const LOG = [
    '10:00:00.0 (1)|EXECUTION_STARTED',
    '10:00:00.0 (2)|CODE_UNIT_STARTED|x|A',
    '10:00:00.0 (3)|CODE_UNIT_FINISHED|A',
].join('\n');

suite('apexLogRewrite', () => {
    let folder = '';
    let file = '';
    setup(() => {
        folder = fs.mkdtempSync(path.join(os.tmpdir(), 'apexlog-'));
        file = path.join(folder, 'a.log');
    });
    teardown(() => fs.rmSync(folder, { recursive: true, force: true }));

    test('prepares a copy and leaves the original alone', async () => {
        fs.writeFileSync(file, LOG);
        const { tempPath, indented } = await prepareRewrite(file, 'indent');
        assert.strictEqual(indented, true);
        assert.ok(tempPath && fs.readFileSync(tempPath, 'utf8').includes('\n 10:00'));
        assert.strictEqual(fs.readFileSync(file, 'utf8'), LOG);
    });

    test('adds a note line when indenting and removes it exactly when unindenting', async () => {
        const logs = [`${LOG}\n`, LOG.replace(/\n/g, '\r\n'), LOG.split('\n')[0], '10:00:00.0 (1)|USER_INFO|x\n'];
        for (const original of logs) {
            fs.writeFileSync(file, original);
            fs.renameSync((await prepareRewrite(file, 'indent')).tempPath ?? '', file);
            assert.ok(fs.readFileSync(file, 'utf8').split('\n')[1].startsWith(INDENT_NOTE), original);
            assert.deepStrictEqual(await prepareRewrite(file, 'indent'), { indented: true });
            fs.renameSync((await prepareRewrite(file, 'unindent')).tempPath ?? '', file);
            assert.strictEqual(fs.readFileSync(file, 'utf8'), original);
        }
    });

    test('writes nothing when there is nothing to change', async () => {
        fs.writeFileSync(file, LOG);
        assert.deepStrictEqual(await prepareRewrite(file, 'unindent'), { indented: false });
        assert.deepStrictEqual(fs.readdirSync(folder), ['a.log']);
    });

    test('keeps bytes that are not UTF-8 exactly', async () => {
        const original = Buffer.concat([Buffer.from(`${LOG}\n`), Buffer.from([0xff, 0xfe])]);
        fs.writeFileSync(file, original);
        const { tempPath } = await prepareRewrite(file, 'indent');
        fs.renameSync(tempPath ?? '', file);
        assert.ok(
            fs
                .readFileSync(file)
                .subarray(-2)
                .equals(Buffer.from([0xff, 0xfe])),
        );
        const undo = await prepareRewrite(file, 'unindent');
        assert.ok(fs.readFileSync(undo.tempPath ?? '').equals(original));
    });
});
