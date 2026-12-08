import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
const files = ["plain", "0", "1", "prefix4", "hand", "hand-auto"].map((mode) =>
  readFileSync(join(dir, "scan-" + mode + ".wasm")),
);
assert.notDeepEqual(
  files[1],
  files[2],
  "grouped scan should change the standalone kernel",
);
const isSpecial = (x) => x < 32 || x === 34 || x === 92;
for (const wasm of files) {
  const {
    instance: { exports: e },
  } = await WebAssembly.instantiate(wasm, {
    env: {
      abort() {
        throw Error("AssemblyScript abort");
      },
    },
  });
  const start = e.memory.grow(1) * 65536;
  const view = new DataView(e.memory.buffer);
  for (const offset of [0, 1, 7, 17]) {
    const p = start + offset;
    for (const len of [
      0, 1, 15, 16, 17, 31, 32, 63, 64, 65, 79, 128, 129, 255,
    ]) {
      for (let i = 0; i < len; i++) view.setUint16(p + 2 * i, 0xdfff, true);
      assert.equal(e.firstStringEvent(p, p + len * 2), p + len * 2);
      for (let i = 0; i < len; i++) {
        for (const value of [
          0, 31, 32, 34, 92, 93, 0x100, 0x8022, 0x805c, 0xffff,
        ]) {
          view.setUint16(p + 2 * i, value, true);
          assert.equal(
            e.firstStringEvent(p, p + len * 2),
            isSpecial(value) ? p + 2 * i : p + 2 * len,
          );
        }
        view.setUint16(p + 2 * i, 0xdfff, true);
      }
    }
    for (let i = 0; i < 160; i++) view.setUint16(p + 2 * i, 127, true);
    for (const lane of [0, 7, 8, 15, 16, 24, 63, 125]) {
      for (let value = 0; value < 65536; value++) {
        view.setUint16(p + 2 * lane, value, true);
        assert.equal(
          e.firstStringEvent(p, p + 320),
          isSpecial(value) ? p + lane * 2 : p + 320,
        );
      }
      view.setUint16(p + 2 * lane, 127, true);
    }
  }
  const limit = e.memory.buffer.byteLength;
  const p = limit - 159;
  for (let i = 0; i < 79; i++) view.setUint16(p + 2 * i, 127, true);
  assert.equal(e.firstStringEvent(p, limit - 1), limit - 1);
  assert.throws(
    () => e.firstStringEvent(p, limit + 16),
    WebAssembly.RuntimeError,
  );
  assert.throws(
    () => e.firstStringEvent(0xfffffff8, 280),
    WebAssembly.RuntimeError,
  );
}
console.log(
  "Window scans matched the scalar oracle on every UTF-16 code unit, unaligned ranges and trapping spans.",
);
