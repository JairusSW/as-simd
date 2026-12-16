import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const limit = 0x100000000;
const nearLimit = limit - 47;
const blocks = 4097;
const windows = [[0x20000, 0x70020], [limit - 64, limit]];
const cases = [["pcmResidual", 3], ["pcmMagnitude", 2], ["complexConjugate", 2]];

async function run(path) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw new Error("abort"); } },
  });
  api.memory.grow((limit - api.memory.buffer.byteLength) / 65536);
  const bytes = new Uint8Array(api.memory.buffer);
  return cases.flatMap(([name, cursors]) => Array.from({ length: cursors }, (_, cursor) => {
    for (const [start, stop] of windows) {
      for (let i = start; i < stop; i++) bytes[i] = (i ^ (i >>> 3) ^ (i >>> 8) ^ (i >>> 16)) & 255;
    }
    const pointers = [0x20001, 0x40001, 0x60001];
    pointers[cursor] = nearLimit;
    const dst = pointers[0];
    const saved = bytes.slice(dst, dst + 32);
    assert.throws(() => api[name](...pointers, blocks), WebAssembly.RuntimeError, `${path}: ${name}/${cursor}`);
    assert.notDeepEqual(bytes.slice(dst, dst + 32), saved, `${path}: ${name}/${cursor} must write before trapping`);
    return windows.map(([start, stop]) => bytes.slice(start, stop));
  }));
}

const [stock, selected] = process.argv.slice(2);
assert.deepEqual(await run(selected), await run(stock));
console.log("Misaligned relative loops preserve all writes before a trap at the full 4 GiB memory limit.");
