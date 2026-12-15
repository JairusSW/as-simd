import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { VectorMapFusion } from "../../transform/lib/map-fusion.js";
import { groupVectorStores } from "../../transform/lib/grouped-stores.js";

const [plain, automatic, text, schedule, width = "4", original] = process.argv.slice(2);
const staged = schedule === "locals" || schedule === "fused-locals";
const exact = schedule === "exact" || schedule === "exact-loads" || schedule === "word-exact";
const compare = async (modules, names) => {
  const instances = await Promise.all(modules.map(async bytes =>
    (await WebAssembly.instantiate(bytes, { env: { abort() { throw Error("abort"); } } })).instance.exports));
  for (const name of names) {
    const cases = [
      [2003, 3, 1001, 0], [2003, 3, 1001, 7], [2003, 3, 1001, 8], [2003, 3, 1001, 33],
      [3, 3, 1001, 17], [1002, 3, 1001, 17], [8, 3, 1001, 17],
      [65521, 3, 1001, 17], [2003, 65491, 1001, 17], [2003, 3, 65527, 17],
    ];
    if (staged || exact) cases.push(
      [20003, 3, 10241, 255], [20003, 3, 10241, 256], [20003, 3, 10241, 257],
      [3, 3, 10241, 260], [3, 5, 10241, 260], [5, 3, 10241, 260], [10241, 3, 10241, 260],
      [20003, 0xfffffff0, 10241, 260], [62521, 3, 10241, 260], [20003, 3, 62521, 260],
    );
    if (exact) cases.push(
      [3, 3, 3, 8], [3, 3, 3, 257], [3, 3, 5, 257], [5, 3, 5, 257],
      [62521, 62521, 10241, 260], [62521, 3, 62521, 260],
    );
    for (const [dst, a, mask, blocks] of cases) {
      const outcome = instances.map(api => {
        const memory = new Uint8Array(api.memory.buffer);
        for (let i = 0; i < memory.length; i++) memory[i] = (i * 37 + (i >> 5)) & 255;
        let trapped = false;
        let result;
        try {
          result = api[name](dst, a, mask, blocks);
        } catch (error) {
          assert.ok(error instanceof WebAssembly.RuntimeError);
          trapped = true;
        }
        return [trapped, result, memory.slice()];
      });
      for (const result of outcome.slice(1))
        assert.deepEqual(result, outcome[0], `${name}/${dst}/${a}/${mask}/${blocks}`);
    }
  }
};

const binaries = [plain, automatic, ...(original ? [original] : [])].map(path => readFileSync(path));
const kernels = ["maskedLuma", "maskedPcm"];
const wat = readFileSync(text, "utf8");
for (const kernel of kernels) {
  const body = new RegExp(`^ \\(func \\$\\S*/${kernel} [^]*?\\n \\)`, "m").exec(wat)?.[0] ?? "";
  const loop = schedule === "fused-locals" ? /\bloop \$[^\s]+-as-simd-fused-map-as-simd-grouped-locals/ :
    staged ? /\bloop \$[^\s]+-as-simd-grouped-locals/ :
    schedule === "exact-loads" ? /\bloop \$[^\s]+-exact-1-as-simd-fused-map-as-simd-grouped-locals/ :
    schedule === "exact" ? /\bloop \$[^\s]+-exact-[\d-]+-as-simd-fused-map/ : /\bloop \$[^\s]+-as-simd-fused-map/;
  if (schedule === "word-exact") {
    assert.match(body, /\bi64\.load\b/, kernel);
    if (width === "static") assert.doesNotMatch(body, /\bselect\b/, kernel);
    else assert.match(body, /\bselect\b/, kernel);
    assert.doesNotMatch(body, /\bcall \$[^\s]*\/__new\b/, kernel);
  } else assert.match(body, loop, kernel);
}
await compare(binaries, kernels);
if (exact) {
  console.log("Exact-input fusion matches the two-pass source for either or both equal inputs, shifted overlaps, and traps.");
  process.exit(0);
}
if (staged) {
  // Leave the carry live across iterations and return its final lane.
  // Grouped loads may move early, but the updates must remain ordered.
  const m = new b.Module();
  m.setFeatures(b.Features.SIMD128);
  m.setMemory(1, 1, "memory");
  const get = index => m.local.get(index, b.i32);
  const c = value => m.i32.const(value);
  const carry = () => m.local.get(5, b.v128);
  const advance = index => m.local.set(index, m.i32.add(get(index), c(16)));
  const iteration = [
    m.local.set(5, m.v128.xor(carry(), m.v128.load(0, 1, get(1)))),
    m.v128.store(0, 1, get(0), m.v128.xor(carry(), m.v128.load(0, 1, get(2)))),
    advance(0), advance(1), advance(2),
  ];
  const original = m.loop("ordered", m.if(get(3), m.block(null, [
    ...iteration, m.local.set(3, m.i32.sub(get(3), c(1))), m.br("ordered"),
  ])));
  const functionBody = loops => m.block(null, [...loops, m.i32x4.extract_lane(carry(), 0)], b.i32);
  const fn = m.addFunction("carry", b.createType([b.i32, b.i32, b.i32, b.i32]), b.i32,
    [b.i32, b.v128], functionBody([original]));
  m.addFunctionExport("carry", "carry");
  const before = m.emitBinary();
  const kind = width.endsWith("e") ? "locals-end-desc" : width.endsWith("r") ? "locals-desc" : "locals";
  const fast = groupVectorStores(m, fn, iteration, 3, 4, "grouped", Number.parseInt(width, 10),
    kind, expr => m.copyExpression(expr));
  assert.ok(fast);
  b._BinaryenFunctionSetBody(fn, functionBody([fast, original]));
  assert.ok(m.validate());
  await compare([before, m.emitBinary()], ["carry"]);
  m.dispose();
  console.log("Grouped masked maps preserved aliases, traps and bytes around the group cutoff.");
  process.exit(0);
}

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
