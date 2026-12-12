import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { VectorMapFusion } from "../../transform/lib/map-fusion.js";

const [plain, automatic, text] = process.argv.slice(2);
const compare = async (modules, names) => {
  const instances = await Promise.all(modules.map(async bytes =>
    (await WebAssembly.instantiate(bytes, { env: { abort() { throw Error("abort"); } } })).instance.exports));
  for (const name of names) {
    for (const [dst, a, mask, blocks] of [
      [2003, 3, 1001, 0], [2003, 3, 1001, 7], [2003, 3, 1001, 8], [2003, 3, 1001, 33],
      [3, 3, 1001, 17], [1002, 3, 1001, 17], [8, 3, 1001, 17],
      [65521, 3, 1001, 17], [2003, 65491, 1001, 17], [2003, 3, 65527, 17],
    ]) {
      const outcome = instances.map(api => {
        const memory = new Uint8Array(api.memory.buffer);
        for (let i = 0; i < memory.length; i++) memory[i] = (i * 37 + (i >> 5)) & 255;
        let trapped = false;
        try {
          api[name](dst, a, mask, blocks);
        } catch (error) {
          assert.ok(error instanceof WebAssembly.RuntimeError);
          trapped = true;
        }
        return [trapped, memory.slice()];
      });
      assert.deepEqual(outcome[1], outcome[0], `${name}/${dst}/${a}/${mask}/${blocks}`);
    }
  }
};

const binaries = [plain, automatic].map(path => readFileSync(path));
const kernels = ["maskedLuma", "maskedPcm"];
const wat = readFileSync(text, "utf8");
for (const kernel of kernels) {
  const body = new RegExp(`^ \\(func \\$\\S*/${kernel} [^]*?\\n \\)`, "m").exec(wat)?.[0] ?? "";
  assert.match(body, /\bloop \$[^\s]+-as-simd-fused-map/, kernel);
}
await compare(binaries, kernels);

// Keep both reads of the previous stage explicit in the IR. Binaryen can
// otherwise merge them before the transform sees the AssemblyScript code.
const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
m.setMemory(1, 1, "memory");
const get = index => m.local.get(index, b.i32);
const c = value => m.i32.const(value);
const address = (base, cursor) => m.i32.add(m.i32.shl(get(cursor), c(4)), get(base));
const load = (base, cursor) => m.v128.load(0, 1, address(base, cursor));
const loop = (label, cursor, value) => [
  m.local.set(cursor, c(0)),
  m.loop(label, m.if(m.i32.gt_u(get(3), get(cursor)), m.block(null, [
    m.v128.store(0, 1, address(0, cursor), value),
    m.local.set(cursor, m.i32.add(get(cursor), c(1))),
    m.br(label),
  ]))),
];
m.addFunction("choose", b.createType([b.i32, b.i32, b.i32, b.i32]), b.none, [b.i32, b.i32], m.block(null, [
  ...loop("map", 4, m.i8x16.add(load(1, 4), load(2, 4))),
  ...loop("choose", 5, m.v128.bitselect(
    m.i8x16.add(load(0, 5), m.i8x16.splat(c(23))),
    m.i8x16.sub(load(0, 5), m.i8x16.splat(c(11))),
    load(2, 5),
  )),
]));
m.addFunctionExport("choose", "choose");
m.addFunction("chooseEarly", b.createType([b.i32, b.i32, b.i32, b.i32]), b.none, [b.i32, b.i32], m.block(null, [
  ...loop("earlyMap", 4, m.i8x16.add(load(1, 4), load(2, 4))),
  ...loop("earlyChoose", 5, m.i8x16.sub(load(2, 5), load(0, 5))),
]));
m.addFunctionExport("chooseEarly", "chooseEarly");
const before = m.emitBinary();
const fusion = new VectorMapFusion(m);
fusion.run();
assert.equal(fusion.rewrites, 2);
assert.ok(m.validate());
const fusedLoop = m.emitText().split("(loop $map-as-simd-fused-map")[1].split("(loop $map")[0];
assert.equal((fusedLoop.match(/\(i8x16\.add/g) ?? []).length, 2);
assert.equal((fusedLoop.match(/\(v128\.load/g) ?? []).length, 2);
const earlyLoop = m.emitText().split("(loop $earlyMap-as-simd-fused-map")[1].split("(loop $earlyMap")[0];
assert.equal((earlyLoop.match(/\(v128\.load/g) ?? []).length, 2);
await compare([before, m.emitBinary()], ["choose", "chooseEarly"]);
m.dispose();
console.log("Masked map fusion preserved bytes and traps and reused its shared input and intermediate.");
