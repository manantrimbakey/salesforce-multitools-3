#!/usr/bin/env bash
# Build wasm/apexlog.wasm from wasm/indent.c (needs clang and wasm-ld). The result is committed; the build checks that it
# matches the source (scripts/dev/check-wasm.js).
set -euo pipefail
cd "$(dirname "$0")/../.."
clang --target=wasm32 -O3 -mbulk-memory -msimd128 -nostdlib -Wl,--no-entry -Wl,--export-memory -o wasm/apexlog.wasm wasm/indent.c
node scripts/dev/check-wasm.js --record
ls -l wasm/apexlog.wasm
