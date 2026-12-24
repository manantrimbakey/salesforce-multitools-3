// Make sure the committed wasm/apexlog.wasm was built from the current source. Checking needs no compiler: the build
// records checksums of the source, the build script and the result.
const { execFileSync } = require('child_process');
const { createHash } = require('crypto');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const INPUTS = ['wasm/indent.c', 'scripts/dev/build-wasm.sh', 'wasm/apexlog.wasm'];
const RECORD = 'wasm/apexlog.wasm.sha256';

const checksums = () =>
    INPUTS.map((file) => {
        const hash = createHash('sha256').update(fs.readFileSync(path.join(root, file)));
        return `${hash.digest('hex')}  ${file}\n`;
    }).join('');

function recorded() {
    try {
        return fs.readFileSync(path.join(root, RECORD), 'utf8');
    } catch {
        return '';
    }
}

/**
 * @param {{ rebuild: boolean }} options rebuild a stale file (needs clang and wasm-ld); without it, only fail, so a
 * release never ships something that is not committed
 */
function checkWasm({ rebuild }) {
    if (recorded() === checksums()) {
        return;
    }
    const help = 'Run `bash scripts/dev/build-wasm.sh` (needs clang and wasm-ld) and commit the files in wasm/.';
    if (!rebuild) {
        throw new Error(`wasm/apexlog.wasm does not match its source. ${help}`);
    }
    console.log('wasm/apexlog.wasm does not match its source, rebuilding');
    try {
        execFileSync('bash', ['scripts/dev/build-wasm.sh'], { cwd: root, stdio: 'inherit' });
    } catch {
        throw new Error(`Could not rebuild wasm/apexlog.wasm. ${help}`);
    }
}

module.exports = { checkWasm, checksums, RECORD };

// `node scripts/dev/check-wasm.js --record` is how build-wasm.sh writes the checksums
if (require.main === module) {
    if (process.argv.includes('--record')) {
        fs.writeFileSync(path.join(root, RECORD), checksums());
    } else {
        checkWasm({ rebuild: false });
    }
}
