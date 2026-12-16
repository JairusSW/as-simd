import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { Parser, PropertyAccessExpression } from "assemblyscript/dist/assemblyscript.js";
import b from "assemblyscript/binaryen";
import { fuseIntegerAffine } from "../../transform/lib/native-integer-affine.js";
import { wordIntegerProductSum } from "../../transform/lib/word-integer-affine.js";

const [dir, fixture, layout, arch, engine] = process.argv.slice(2);
const unboxed = layout === "unboxed";
const portable = layout === "portable" || unboxed;
const specs = {
  counterMerge: [64, [0x9e3779b185ebca87n, 0xc2b2ae3d27d4eb4fn], 1n, 0n],
  counterResidual: [64, [0xbf58476d1ce4e5b9n], -1n, 0n],
  sensorSum: [32, [511n, -257n, 827n, -43n], 1n, 3000n],
  pcmDifference: [16, [-929n], -1n, 0n],
};
const capacity = 32768;
const cases = [
  [2, 7, 3, 0], [12031, 101, 6148, 127], [12032, 100, 6144, 128],
  [12033, 103, 6145, 257], [129, 129, 8128, 257], [130, 129, 8192, 129],
  [128, 129, 8192, 129], [129, 129, 129, 129], [129, 8192, 128, 129],
  [capacity - 2049, 512, 8192, 129], [512, capacity - 2049, 8192, 129],
  [512, 8192, capacity - 2049, 129], [512, capacity - 15, capacity - 31, 1],
];
let state = 0x31a7f598;
const payload = Uint8Array.from({ length: 65536 }, (_, i) => {
  state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
  return i % 101 === 0 ? 255 : i % 71 === 0 ? 0 : state;
});
writeFileSync(fixture, payload);

function oracle([width, scales, sign, bias], [dst, a, c, blocks]) {
  const output = payload.slice(0, capacity);
  const view = new DataView(output.buffer);
  const read = pos => BigInt(width === 64 ? view.getBigUint64(pos, true) :
    width === 32 ? view.getUint32(pos, true) : view.getUint16(pos, true));
  const laneBytes = width / 8;
  for (let offset = 0; offset < blocks * 16; offset += 16) {
    if (Math.max(dst, a, c) + offset + 16 > capacity) return { output, trap: true };
    const lanes = Array.from({ length: 16 / laneBytes }, (_, lane) => {
      const index = offset + lane * laneBytes;
      return BigInt.asUintN(width, (read(a + index) + sign * read(c + index)) * scales[lane % scales.length] + bias);
    });
    for (const [lane, value] of lanes.entries()) {
      const index = dst + offset + lane * laneBytes;
      if (width === 64) view.setBigUint64(index, value, true);
      else if (width === 32) view.setUint32(index, Number(value), true);
      else view.setUint16(index, Number(value), true);
    }
  }
  return { output, trap: false };
}

const bodies = {};
const gpProducts = {};
const allocatorCalls = {};
function reachableProducts(mod, name, path = new Set()) {
  const fn = mod.getFunction(name);
  if (!fn || path.has(name)) return 0;
  const { body } = b.getFunctionInfo(fn);
  if (!body) return 0;
  const wat = b.emitText(body);
  const active = new Set([...path, name]);
  // Count a shared helper at each call site. Some portable builds keep
  // their lane products in helpers while others inline them in the kernel.
  return [...wat.matchAll(/i(?:32|64)\.mul/g)].length +
    [...wat.matchAll(/\(call \$([^\s()]+)/g)].reduce((sum, call) => sum + reachableProducts(mod, call[1], active), 0);
}
const profiles = portable ? ["plain", unboxed ? "word-boxed" : "polyfill", "word-control", "word-factored"] :
  ["plain", "control", "hand", "factored", "mixed"];
if (layout === "selected") profiles.push("selected");
for (const profile of profiles) {
  const bytes = readFileSync(`${dir}/${profile}.wasm`);
  const mod = b.readBinary(bytes);
  gpProducts[profile] = {};
  allocatorCalls[profile] = {};
  const allocator = b.getExportInfo(mod.getExport("__new")).value;
  bodies[profile] = Object.fromEntries(Object.keys(specs).map(name => {
    const { value } = b.getExportInfo(mod.getExport(name));
    if (portable) gpProducts[profile][name] = reachableProducts(mod, value);
    const wat = b.emitText(b.getFunctionInfo(mod.getFunction(value)).body);
    if (unboxed) allocatorCalls[profile][name] = [...wat.slice(wat.indexOf("(loop")).matchAll(/\(call \$([^\s()]+)/g)]
      .filter(call => call[1] === allocator).length;
    return [name, wat];
  }));
  mod.dispose();
  const { instance: { exports } } = await WebAssembly.instantiate(bytes, { env: { abort() { throw Error("abort"); } } });
  let base;
  if (portable) {
    // Portable wrappers can allocate vector boxes. Keep their GC metadata
    // outside the test fixture and refresh the view if memory grows.
    base = exports.__pin(exports.__new(capacity, 1));
  } else {
    exports.memory.grow(1);
    base = exports.memory.buffer.byteLength - capacity;
  }
  const data = () => new Uint8Array(exports.memory.buffer, base, capacity);
  for (const [name, spec] of Object.entries(specs)) for (const args of cases) {
    const { output, trap } = oracle(spec, args);
    if (portable && trap) continue;
    data().set(payload.subarray(0, capacity));
    const invoke = () => exports[name](base + args[0], base + args[1], base + args[2], args[3]);
    if (trap) assert.throws(invoke, WebAssembly.RuntimeError);
    else invoke();
    assert.deepEqual(data(), output, `${profile}/${name}/${args}`);
  }
}

for (const [name, [width]] of portable ? [] : Object.entries(specs)) {
  const product = new RegExp(`i${width}x${128 / width}\\.mul`, "g");
  const perInput = profile => {
    const body = bodies[profile][name];
    return [...body.matchAll(product)].length / [...body.matchAll(/v128\.load/g)].length;
  };
  assert.equal(perInput("control"), 1, `${name} keeps both products in the control`);
  assert.equal(perInput("factored"), 0.5, `${name} fuses the products`);
  if (width === 64) assert.match(bodies.mixed[name], /i64\.mul/, `${name} has GP products in the mixed loop`);
  if (width === 64 && layout === "selected") {
    const schedule = arch === "arm64" && engine === "v8" || arch === "x64" && engine === "jsc" ? "mixed" : "factored";
    assert.ok(bodies.selected[name] === bodies[schedule][name], `${arch}/${engine}/${name} must match ${schedule}`);
  }
}

if (portable) {
  for (const name of Object.keys(specs)) {
    const control = gpProducts["word-control"][name], factored = gpProducts["word-factored"][name];
    console.log(`${dir}/${name}: ${control} → ${factored} GP multiply sites`);
    assert.ok(factored < control, `${name} fuses the SWAR products`);
    if (unboxed) assert.equal(allocatorCalls["word-factored"][name], 0, `${name} must keep boxed values out of the loop`);
  }
  if (unboxed) assert.ok(Object.values(allocatorCalls["word-boxed"]).some(count => count > 0));
  const parser = new Parser();
  parser.parseFile(`
    const unequal = i64x2.add(i64x2.mul(a, i64x2(11, -13)), i64x2.mul(b, i64x2(11, -14)));
    const effectful = i64x2.add(i64x2.mul(a, i64x2(11, load<i64>(p))), i64x2.mul(b, i64x2(11, -13)));
    const equal = i64x2.add(i64x2.mul(a, i64x2(11, -13)), i64x2.mul(b, i64x2(11, -13)));
  `, "product-scales.ts", true);
  const [unequal, effectful, equal] = parser.sources[0].statements.map(statement => statement.declarations[0].initializer);
  const lane = call => call.expression instanceof PropertyAccessExpression ? `${call.expression.property.text}<i64>` : undefined;
  const constructor = call => call.expression.text === "i64x2" ? 64 : undefined;
  const match = expr => wordIntegerProductSum(expr, lane, constructor, value => value);
  assert.equal(match(unequal), undefined);
  assert.equal(match(effectful), undefined);
  assert.deepEqual(match(equal)?.multipliers, [11n, (1n << 64n) - 13n]);
}

const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
for (const name of ["first", "second"]) m.addFunctionImport(name, "test", name, b.none, b.i32);
const operand = (call, scale) => m.i32x4.mul(m.i32x4.splat(m.call(call, [], b.i32)), m.i32x4.splat(m.i32.const(scale)));
const unequal = m.i32x4.add(operand("first", 41), operand("second", 43));
assert.equal(fuseIntegerAffine(m, unequal, "all"), unequal);
const original = m.i32x4.sub(operand("first", 41), operand("second", 41));
const rewritten = fuseIntegerAffine(m, original, "all");
assert.notEqual(rewritten, original);
m.addFunction("run", b.none, b.i32, [], m.i32x4.extract_lane(rewritten, 0));
m.addFunctionExport("run", "run");
assert.ok(m.validate());
const calls = [];
const { instance } = await WebAssembly.instantiate(m.emitBinary(), { test: {
  first() { calls.push("first"); return 12; },
  second() { calls.push("second"); return -13; },
} });
assert.equal(instance.exports.run(), 1025);
assert.deepEqual(calls, ["first", "second"]);
m.dispose();
console.log(`${dir}: exact products, overlaps, and reduced multiply counts checked${portable ? "." : ", including trap prefixes."}`);
