import * as assert from 'assert';
import { isSalesforceProject } from '../utils/projectDetect';

const existsOnly =
    (...files: string[]) =>
    async (segments: readonly string[]) =>
        files.includes(segments.join('/'));

suite('projectDetect', () => {
    test('sfdx-project.json alone marks a project (no local org config yet)', async () => {
        assert.strictEqual(await isSalesforceProject(existsOnly('sfdx-project.json')), true);
    });

    test('either org config file marks a project', async () => {
        assert.strictEqual(await isSalesforceProject(existsOnly('.sf/config.json')), true);
        assert.strictEqual(await isSalesforceProject(existsOnly('.sfdx/sfdx-config.json')), true);
    });

    test('a plain folder is not a project', async () => {
        assert.strictEqual(await isSalesforceProject(existsOnly('package.json')), false);
    });

    test('a failing check counts as missing instead of throwing', async () => {
        const exists = async (segments: readonly string[]) => {
            if (segments[0] === 'sfdx-project.json') {
                throw new Error('permission denied');
            }
            return segments[0] === '.sf';
        };
        assert.strictEqual(await isSalesforceProject(exists), true);
        assert.strictEqual(
            await isSalesforceProject(async () => {
                throw new Error('boom');
            }),
            false,
        );
    });
});
