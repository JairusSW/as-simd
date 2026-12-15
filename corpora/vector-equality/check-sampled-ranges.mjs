import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { batchNativeRecordCount } from "../../transform/lib/native-record-count.js";

const dir = process.argv[2];
const count = 8193;
const span = count * 16;
const modules = ["plain", "field-adaptive", "shuffle4", "narrow8"].map(name => {
  const binary = new WebAssembly.Module(readFileSync(`${dir}/${name}.wasm`));
  const imports = { env: { abort() { throw new Error("AssemblyScript abort"); } } };
  const { exports: api } = new WebAssembly.Instance(binary, imports);
  const base = api.memory.grow(5) * 65536;
  const bytes = new Uint8Array(api.memory.buffer);
  const first = base + 1, second = first + span + 2;
  for (let i = 0; i < span; i++) bytes[first + i] = i * 29;
  bytes.copyWithin(second, first, first + span);
  for (let i = 0; i < count; i++) bytes[second + 16 * i + i % 16] ^= i % 3 ? 127 : 0;
  return { name, api, bytes, first, second };
});
for (const name of ["alpha", "depth", "timestamp", "codeUnitPage"]) {
  for (const blocks of [4095, 4096, 4097, 8191, 8192, 8193]) {
    const results = modules.map(({ api, bytes, first, second }) => {
      const exact = bytes.length - blocks * 16;
      const compare = (a, b) => api[name](0, a, b, blocks);
      assert.throws(() => compare(first, exact + 1), WebAssembly.RuntimeError);
      assert.throws(() => compare(exact + 1, first), WebAssembly.RuntimeError);
      return [compare(first, second), compare(first, first), compare(first, exact), compare(exact, first)];
    });
    for (const [i, found] of results.slice(1).entries())
      assert.deepEqual(found, results[0], `${modules[i + 1].name}/${name}/${blocks}`);
  }
}
console.log("Sampled comparisons match at both range cutoffs, on aliasing input, and at either memory boundary.");

for (let fields = 1; fields <= 8; fields++) {
  const offsets = new Set(Array.from({ length: fields }, (_, i) => (3 + i * 5) % 16));
  const mask = Array.from({ length: 16 }, (_, i) => offsets.has(i) ? -1 : 0).join(" ");
  for (const equal of [false, true]) {
    const chosen = `(v128.any_true (v128.and
      (v128.xor (v128.load (local.get $a)) (v128.load (local.get $b))) (v128.const i8x16 ${mask})))`;
    const test = equal ? `(i32.eqz ${chosen})` : chosen;
    const m = b.parseText(`(module (memory (export "memory") 1)
      (func $run (export "run") (param $a i32) (param $b i32) (param $n i32) (result i32)
        (local $saved i32) (local $total i32)
        (loop $again
          (local.set $n (i32.sub (local.tee $saved (local.get $n)) (i32.const 1)))
          (if (local.get $saved) (then
            (local.set $total (i32.add (local.get $total) ${test}))
            (local.set $a (i32.add (local.get $a) (i32.const 16)))
            (local.set $b (i32.add (local.get $b) (i32.const 16)))
            (br $again))))
        (local.get $total)))`);
    try {
      m.setFeatures(b.Features.SIMD128);
      const func = m.getFunction("run");
      const body = b.getFunctionInfo(func).body;
      const loop = b.getExpressionInfo(b.getExpressionInfo(body).children[0]);
      const guard = b.getExpressionInfo(b.getExpressionInfo(loop.body).children[1]);
      const work = b.getExpressionInfo(guard.ifTrue).children.slice(0, -1);
      const grouped = batchNativeRecordCount(m, func, work, 2, 3, "sampled", "shuffle4");
      assert.ok(grouped, `${fields} fields, equality ${equal}`);
      const original = b.getExpressionInfo(body).children[0];
      b._BinaryenBlockSetChildAt(body, 0, m.block(null, [grouped, original]));
      assert.ok(m.validate());
      const api = new WebAssembly.Instance(new WebAssembly.Module(m.emitBinary())).exports;
      const bytes = new Uint8Array(api.memory.buffer);
      for (let lane = 0; lane < 16; lane++) {
        bytes[2049 + lane] = 63;
        for (const blocks of [3, 4, 5, 9]) {
          const changed = Number(offsets.has(lane));
          assert.equal(api.run(1, 2049, blocks), equal ? blocks - changed : changed);
        }
        bytes[2049 + lane] = 0;
      }
    } finally {
      m.dispose();
    }
  }
}
console.log("Packed shuffles preserve equality and inequality for one through eight sampled bytes.");
