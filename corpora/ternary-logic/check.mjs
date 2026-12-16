import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { booleanRecipes } from "../../transform/lib/boolean-recipes.js";
import { synthesizeTernaryLogic } from "../../transform/lib/ternary-logic.js";

const [dir, fastSelect] = process.argv.slice(2);
const selectCost = fastSelect === "1" ? 1 : 3;
const kernels = {
  consensusMask: (a, b, c) => a + b + c >= 2,
  disagreementMask: (a, b, c) => a !== b || b !== c,
  unanimousMask: (a, b, c) => a === b && b === c,
  maskedAgreement: (a, b, c) => !a && b !== c,
};
function evaluate(recipe, assignment) {
  if (recipe.kind === "input") return (assignment & (1 << recipe.index)) !== 0;
  if (recipe.kind === "constant") return !!recipe.bits;
  const [a, b, mask] = recipe.args.map(child => evaluate(child, assignment));
  switch (recipe.op) {
    case "and": return a && b;
    case "andnot": return a && !b;
    case "or": return a || b;
    case "xor": return a !== b;
    case "not": return !a;
    case "select": return mask ? a : b;
  }
}
for (const cost of [1, 3]) {
  const recipes = booleanRecipes(cost);
  for (const [bits, recipe] of recipes)
    for (let i = 0; i < 8; i++)
      assert.equal(evaluate(recipe, i), Boolean(bits & (1 << i)));
  assert.equal(recipes.get(0xe8).cost, cost === 1 ? 2 : 4);
}

// Even when the result becomes one existing input, an otherwise unused
// original load must still trap before the store.
const trap = b.parseText(`(module
  (memory $0 1)
  (func $write (export "write") (param $a i32) (param $b i32) (param $c i32)
    (v128.store (i32.const 100)
      (v128.or
        (v128.or (v128.and (v128.load (local.get $a)) (v128.load (local.get $b)))
          (v128.andnot (v128.load (local.get $a)) (v128.load (local.get $b))))
        (v128.xor (v128.load (local.get $c)) (v128.load (local.get $c))))))
  (export "memory" (memory $0)))`);
trap.setFeatures(trap.getFeatures() | b.Features.SIMD128);
const store = b.getFunctionInfo(trap.getFunction("write")).body;
const original = b.getExpressionInfo(store).value;
const fused = synthesizeTernaryLogic(trap, trap.getFunction("write"), original, true, selectCost);
assert.notEqual(fused, original);
b._BinaryenStoreSetValue(store, fused);
assert.ok(trap.validate());
const { instance: { exports: trapExports } } = await WebAssembly.instantiate(trap.emitBinary());
trap.dispose();
const trapData = new Uint8Array(trapExports.memory.buffer);
trapData.fill(13, 100, 116);
trapData.fill(41, 200, 216);
assert.throws(() => trapExports.write(200, 400, 65528), WebAssembly.RuntimeError);
assert.deepEqual([...trapData.subarray(100, 116)], Array(16).fill(13));
trapExports.write(200, 400, 512);
assert.deepEqual([...trapData.subarray(100, 116)], Array(16).fill(41));

const size = 4096;
let seed = 0xda425c23;
const input = Uint8Array.from({ length: size }, () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed;
});
const logic = /v128\.(?:andnot|and|or|xor|not|bitselect)\b/g;
const reference = {};
for (const profile of ["plain", "control", "hand", "auto"]) {
  const bytes = readFileSync(`${dir}/${profile}.wasm`);
  const module = b.readBinary(bytes);
  for (const name of Object.keys(kernels)) {
    const { value } = b.getExportInfo(module.getExport(name));
    const body = b.emitText(b.getFunctionInfo(module.getFunction(value)).body);
    const operations = body.match(logic)?.length ?? 0;
    const selects = body.match(/v128\.bitselect\b/g)?.length ?? 0;
    const stores = body.match(/v128\.store\b/g)?.length ?? 0;
    assert.ok(stores > 0);
    const rate = (operations + selects * (selectCost - 1)) / stores;
    if (profile === "control") reference[name] = rate;
    if (profile === "auto") assert.ok(rate < reference[name], `${name} did not fuse (${rate} vs. ${reference[name]})`);
  }
  module.dispose();
  const { instance: { exports } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("unexpected abort"); } },
  });
  const base = (exports.memory.grow(1) + 1) * 65536 - size;
  const observed = new Uint8Array(exports.memory.buffer, base, size);
  for (const [name, evaluateBit] of Object.entries(kernels)) {
    for (const [dst, src, other, blocks] of [
      [1459, 11, 817, 0], [1459, 11, 817, 1], [2159, 11, 1117, 65],
      [11, 11, 1209, 67], [23, 11, 1109, 67], [11, 13, 41, 67],
      [21, size - 785, 1109, 51], [size - 785, 21, 1009, 51], [101, 1219, size - 785, 51],
    ]) {
      const expected = input.slice();
      observed.set(expected);
      let processed = 0;
      for (; processed < blocks; processed++) {
        const offset = processed * 16;
        if (Math.max(dst, src, other) + offset + 16 > size) break;
        const row = Array.from({ length: 16 }, (_, i) => {
          const a = expected[src + offset + i], b = expected[other + offset + i], c = expected[dst + offset + i];
          let result = 0;
          for (let bit = 0; bit < 8; bit++)
            if (evaluateBit((a >> bit) & 1, (b >> bit) & 1, (c >> bit) & 1)) result |= 1 << bit;
          return result;
        });
        expected.set(row, dst + offset);
      }
      const run = () => exports[name](base + dst, base + src, base + other, blocks);
      const label = `${profile}/${name}/${dst},${src},${other},${blocks}`;
      if (processed < blocks) assert.throws(run, WebAssembly.RuntimeError, label);
      else run();
      assert.deepEqual(observed, expected, label);
    }
  }
}
console.log("Boolean synthesis matched the truth tables, memory oracle, and trap prefixes.");
