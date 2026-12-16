import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [dir, arch] = process.argv.slice(2);
const units = {
  findControlByte: [1, 31, 32, "i8x16.min_u"],
  findNegativePeak: [2, -30000, -29999, "i16x8.min_s"],
  findHighCounter: [4, 0xa0000001, 0xa0000000, "i32x4.max_u"],
};

for (const profile of ["plain", "control", "hand", "extrema", "any", "legacy", "guarded"]) {
  const wasm = readFileSync(dir + "/" + profile + ".wasm");
  const wat = readFileSync(dir + "/" + profile + ".wat", "utf8");
  const { instance: { exports: api } } = await WebAssembly.instantiate(wasm, {
    env: { abort() { throw Error("unexpected abort"); } },
  });
  const end = (api.memory.grow(1) + 1) * 65536;
  const bytes = new Uint8Array(api.memory.buffer);
  const view = new DataView(api.memory.buffer);
  for (const [name, [unit, hit, adjacent, instruction]] of Object.entries(units)) {
    const start = wat.search(new RegExp("\\n \\(func \\$[^\\s]+/" + name + " \\("));
    assert.ok(start >= 0, name);
    const endOfFunction = wat.indexOf("\n (func", start + 1);
    const code = wat.slice(start, endOfFunction === -1 ? undefined : endOfFunction);
    const grouped = profile !== "plain" && profile !== "control";
    assert.equal(code.includes(instruction), grouped, profile + "/" + name);
    const usesAny = profile === "any" || profile === "hand" ||
      arch === "arm64" && (profile === "legacy" || profile === "guarded");
    assert.equal(code.includes("v128.any_true"), usesAny, profile + "/" + name);
    assert.equal(code.includes("-as-simd-scan-guarded"), profile === "guarded", profile + "/" + name);
    const set = (p, x) => view["setUint" + unit * 8](p, x, true);
    const run = (p, count) => api[name](0, p, 0, count);
    const p = end - 513;
    for (const blocks of [0, 1, 4, 5, 8, 9, 16]) {
      const len = blocks * 16;
      bytes.fill(77, p, p + len);
      assert.equal(run(p, blocks), len, name);
      for (let at = 0; at < len; at += unit) {
        set(p + at, adjacent);
        assert.equal(run(p, blocks), len, name + " adjacent");
        set(p + at, hit);
        set(p + len - unit, hit);
        assert.equal(run(p, blocks), at, name + " first hit " + at);
        bytes.fill(77, p + at, p + at + unit);
        bytes.fill(77, p + len - unit, p + len);
      }
    }
    const edge = end - 80;
    bytes.fill(77, edge, end);
    set(edge + 64, hit);
    assert.equal(run(edge, 9), 64, name + " hit before trap");
    set(edge + 64, adjacent);
    assert.throws(() => run(edge, 9), WebAssembly.RuntimeError, name);
    assert.throws(() => run(end - 8, 1), WebAssembly.RuntimeError, name);
    // A wrapped end is below the cursor, so the source never loads.
    assert.equal(run(0xfffffff0, 2), 32, name + " wrapped end");
  }
}
