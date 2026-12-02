import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const modules = [];
for (const path of process.argv.slice(2)) {
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(path), {
    env: {
      abort() {
        throw Error("abort");
      },
    },
  });
  const base = api.memory.grow(1) * 65536;
  modules.push({ api, base });
}
assert.equal(modules.length, 2);
function run({ api, base }, units, event, position, offset, atEnd) {
  const memory = new Uint8Array(api.memory.buffer);
  const ptr = atEnd ? memory.length - 128 : base + 513;
  const dst = atEnd ? base : ptr + offset;
  memory.fill(0xaf, base);
  const view = new DataView(memory.buffer);
  for (let i = 0; i < units && ptr + 2 * i + 2 <= memory.length; i++)
    view.setUint16(ptr + 2 * i, i === position ? event : 65 + (i % 26), true);
  let length;
  try {
    length = api.utf16le_to_utf8(ptr, units, dst);
  } catch (error) {
    if (!(error instanceof WebAssembly.RuntimeError)) throw error;
    length = "trap";
  }
  return [length, memory.slice(base)];
}
for (const n of [0, 15, 16, 27, 28, 63, 64, 65, 96, 127, 128, 129, 255]) {
  for (const [event, pos] of [
    [0, -1],
    [127, 0],
    [128, 15],
    [255, 62],
    [2048, 63],
    [0xd800, 64],
    [0xdc00, 95],
    [0xfffe, 127],
  ]) {
    for (const offset of [-123, 0, 1, 15, 128, 700]) {
      for (const end of [false, true]) {
        const [control, changed] = modules.map((m) =>
          run(m, n, event, pos, offset, end),
        );
        assert.deepEqual(
          changed,
          control,
          JSON.stringify({ n, event, pos, offset, end }),
        );
      }
    }
  }
}
console.log(
  "Prefix preserved encoder results, memory writes and traps across block boundaries.",
);
