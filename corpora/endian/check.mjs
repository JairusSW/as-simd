import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dir = "build/corpora/endian/";
const modules = new Map();
for (const name of [
  "plain",
  "hand",
  "auto",
  "swizzle",
  "selected",
  "selected-words",
  "swar",
  "wide",
  "wide4",
  "last",
  "intrinsic",
  "intrinsic-auto",
  "live-plain",
  "live-auto",
]) {
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(dir + name + ".wasm"));
  api.memory.grow(1);
  modules.set(name, api);
}
const seed = Uint8Array.from(
  { length: 65536 },
  (_, i) => (i * 97 + (i >>> 4)) & 255,
);
function run(mode, name, args) {
  const api = modules.get(mode);
  const view = new Uint8Array(api.memory.buffer);
  view.set(seed);
  let trapped = false;
  try {
    api[name](...args);
  } catch (err) {
    assert.ok(err instanceof WebAssembly.RuntimeError);
    trapped = true;
  }
  return { trapped, bytes: view.slice() };
}
for (const [name, size] of [
  ["pcm16", 2],
  ["raster32", 4],
  ["words64", 8],
]) {
  for (const blocks of [0, 1, 2, 4, 5, 16, 17, 65]) {
    for (const [dst, src] of [
      [97, 3],
      [3, 97],
      [7, 7],
      [57, 42],
      [59, 42],
      [43, 42],
      [65514, 2],
      [12, 65507],
      [0xfffffffe, 9],
    ]) {
      for (const [base, variants] of [
        ["plain", ["hand", "auto", "swizzle", "selected"]],
        ["swar", ["wide", "wide4", "last", "selected-words", "intrinsic", "intrinsic-auto"]],
      ]) {
        const result = run(base, name, [dst, src, blocks]);
        for (const mode of variants)
          assert.deepEqual(
            run(mode, name, [dst, src, blocks]),
            result,
            [mode, name, dst, src, blocks].join("/"),
          );
      }
    }
    const expected = seed.slice();
    const out = 4000,
      start = 17;
    for (let i = 0; i < blocks * 16; i++)
      expected[out + i] = seed[start + (i & -size) + size - 1 - (i % size)];
    for (const mode of ["auto", "wide", "wide4", "last"])
      assert.deepEqual(run(mode, name, [out, start, blocks]).bytes, expected);
  }
}
for (const [dst, src] of [
  [3, 500],
  [9, 9],
  [10, 9],
  [31, 4],
  [65527, 0],
  [0, 65529],
  [0xfffffff8, 0],
]) {
  for (const count of [
    0, 1, 3, 4, 5, 16, 17, 63, 256, 0x40000000, 0xffffffff,
  ]) {
    const args = [dst, src, count, 42];
    assert.deepEqual(
      run("live-auto", "scalarLive", args),
      run("live-plain", "scalarLive", args),
    );
  }
  assert.deepEqual(
    run("live-auto", "predict", [dst, src, 65]),
    run("live-plain", "predict", [dst, src, 65]),
  );
  assert.deepEqual(
    run("live-auto", "vectorLive", [src, dst]),
    run("live-plain", "vectorLive", [src, dst]),
  );
}
for (const mode of ["wide", "wide4", "last", "intrinsic-auto"])
  assert.equal(
    (readFileSync(dir + mode + ".wat", "utf8").match(/i8x16.shuffle/g) || [])
      .length,
    mode === "wide" ? 3 : 15,
  );
assert.match(readFileSync(dir + "live-auto.wat", "utf8"), /word-permutation/);
console.log(
  "Endian conversion matched the byte oracle, overlap, traps and live locals.",
);

const shared = readFileSync(dir + "shared.wat", "utf8");
assert.match(shared, /shared/);
assert.doesNotMatch(shared, /word-permutation|i8x16.shuffle/);
assert.doesNotMatch(
  readFileSync(dir + "scalar-only.wat", "utf8"),
  /v128|i8x16/,
);

for (const mode of ["selected", "selected-words"])
  assert.equal((readFileSync(dir+mode+".wat","utf8").match(/i8x16.swizzle/g) || []).length, 10);
