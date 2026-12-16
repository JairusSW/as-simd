import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { fuseIntegerAffine } from "../../transform/lib/native-integer-affine.js";

const [dir, fixture, layout] = process.argv.slice(2);
const portable = layout === "portable";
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
for (const profile of portable ? ["polyfill", "word-control", "word-factored"] :
  ["plain", "control", "hand", "factored", "mixed"]) {
  const bytes = readFileSync(`${dir}/${profile}.wasm`);
  const mod = b.readBinary(bytes);
  bodies[profile] = Object.fromEntries(Object.keys(specs).map(name => {
    const { value } = b.getExportInfo(mod.getExport(name));
    return [name, b.emitText(b.getFunctionInfo(mod.getFunction(value)).body)];
  }));
  mod.dispose();
  const { instance: { exports } } = await WebAssembly.instantiate(bytes, { env: { abort() { throw Error("abort"); } } });
  exports.memory.grow(1);
  const base = exports.memory.buffer.byteLength - capacity;
  const data = new Uint8Array(exports.memory.buffer, base, capacity);
  for (const [name, spec] of Object.entries(specs)) for (const args of cases) {
    const { output, trap } = oracle(spec, args);
    data.set(payload.subarray(0, capacity));
    const invoke = () => exports[name](base + args[0], base + args[1], base + args[2], args[3]);
    if (trap) assert.throws(invoke, WebAssembly.RuntimeError);
    else invoke();
    assert.deepEqual(data, output, `${profile}/${name}/${args}`);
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
}

if (portable) {
  const products = (profile, name) => [...bodies[profile][name].matchAll(/i(?:32|64)\.mul/g)].length;
  for (const name of Object.keys(specs)) {
    const control = products("word-control", name), factored = products("word-factored", name);
    console.log(`${dir}/${name}: ${control} → ${factored} GP multiply sites`);
    if (specs[name][0] === 64) assert.ok(factored < control, `${name} fuses the SWAR products`);
  }
}

const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
for (const name of ["first", "second"]) m.addFunctionImport(name, "test", name, b.none, b.i32);
const operand = (call, scale) => m.i32x4.mul(m.i32x4.splat(m.call(call, [], b.i32)), m.i32x4.splat(m.i32.const(scale)));
const unequal = m.i32x4.add(operand("first", 41), operand("second", 43));
assert.equal(fuseIntegerAffine(m, unequal, true), unequal);
const original = m.i32x4.sub(operand("first", 41), operand("second", 41));
const rewritten = fuseIntegerAffine(m, original, true);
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
console.log(`${dir}: exact products, overlaps, trap prefixes, and reduced multiply counts checked.`);
