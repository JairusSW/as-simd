import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dir = process.argv[2] ?? "build/json-number";
const p = 3;
const cases = [
  ["digits-current", "digit4", 4], ["digits-gp", "digit4", 4], ["digits-simd", "digit4", 4],
  ["digits-current", "digit8", 8], ["digits-gp", "digit8", 8], ["digits-simd", "digit8", 8],
  ...[0, 1, 2].map(mode => [`decimal-${mode}`, "fraction14", 14]),
];
for (const [module, name, width] of cases) {
  const { instance: { exports: api } } =
    await WebAssembly.instantiate(readFileSync(`${dir}/${module}.wasm`));
  api.memory.grow(1);
  const view = new DataView(api.memory.buffer);
  const input = "12345678901234".slice(0, width);
  const whole = BigInt(input);
  const read = wide => wide === 14
    ? BigInt.asUintN(64, api[name](p))
    : BigInt(api[name](p) >>> 0);
  const invalid = (1n << BigInt(width === 14 ? 64 : 32)) - 1n;
  for (let lane = 0; lane < width; lane++) {
    for (let i = 0; i < width; i++) view.setUint16(p + 2 * i, input.charCodeAt(i), true);
    for (let code = 0; code < 65536; code++) {
      view.setUint16(p + 2 * lane, code, true);
      const expected = code >= 48 && code <= 57
        ? whole + BigInt(code - input.charCodeAt(lane)) * 10n ** BigInt(width - lane - 1)
        : invalid;
      assert.equal(read(width), expected, module);
    }
  }
  let state = 19;
  for (let trial = 0; trial < 1024; trial++) {
    let expected = 0n;
    let valid = true;
    for (let i = 0; i < width; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const code = trial < 512 ? 48 + (state % 10) : state >>> 16;
      view.setUint16(p + 2 * i, code, true);
      valid &&= code >= 48 && code <= 57;
      expected = expected * 10n + BigInt(code - 48);
    }
    assert.equal(read(width), valid ? expected : invalid, module);
  }
  const last = view.byteLength - width * 2;
  for (let i = 0; i < width; i++) view.setUint16(last + 2 * i, input.charCodeAt(i), true);
  assert.equal(BigInt(api[name](last)), whole);
  assert.throws(() => api[name](last + 1), WebAssembly.RuntimeError);
  if (name === "digit8") {
    for (let i = 0; i < 4; i++) {
      view.setUint16(p + i * 2, input.charCodeAt(i), true);
      view.setUint16(p + 32 + i * 2, input.charCodeAt(i + 4), true);
    }
    assert.equal(api.separate8(p, p + 32), Number(whole));
    assert.throws(() => api.separate8(p, view.byteLength - 7), WebAssembly.RuntimeError);
  }
}
assert.notDeepEqual(readFileSync(`${dir}/digits-current.wasm`), readFileSync(`${dir}/digits-gp.wasm`));
assert.notDeepEqual(readFileSync(`${dir}/digits-gp.wasm`), readFileSync(`${dir}/digits-simd.wasm`));
console.log("All decimal folds matched the integer oracle and preserved boundary traps.");
