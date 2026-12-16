import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { ByteSetRewriter } from "../../transform/lib/byte-set.js";

const [fixture, arch, ...paths] = process.argv.slice(2);
const input = Buffer.alloc(65536);
const alphabet = Buffer.from('{"sensor_42": -1.25e+08, "RGBA": "FF_a3:_%2f"} \t\n', "utf8");
let state = 0x4cf187ab;
for (let i = 0; i < input.length; i++) {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  input[i] = i % 7 === 0 ? state & 255 : alphabet[(state >>> 0) % alphabet.length];
}
writeFileSync(fixture, input);

const digit = x => x >= 48 && x <= 57;
const kernels = {
  utf8NonLeading: x => x < 192,
  hexCandidates: x => digit(x) || ((x | 32) >= 97 && (x | 32) <= 102),
  numberCandidates: x => digit(x) || (x | 32) === 101 || [43, 45, 46].includes(x),
  tokenCandidates: x => digit(x) || ((x | 32) >= 97 && (x | 32) <= 122) || x === 45 || x === 95,
};
for (const path of paths) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(2) * 65536;
  const bytes = new Uint8Array(api.memory.buffer, base);
  for (const [name, predicate] of Object.entries(kernels)) {
    for (const phase of [0, 1]) {
      const p = base + phase;
      for (let byte = 0; byte < 256; byte++) {
        for (let lane = 0; lane < 16; lane++) {
          bytes.fill(255, phase, phase + 16);
          bytes[phase + lane] = byte;
          assert.equal(api[name](p, 1), Number(predicate(byte)), `${path}: ${name} byte ${byte}, lane ${lane}`);
        }
      }
      bytes.set(input, phase);
      for (const blocks of [0, 1, 3, 17, 255, 4096]) {
        const expected = input.subarray(0, blocks * 16).reduce((total, x) => total + Number(predicate(x)), 0);
        assert.equal(api[name](p, blocks), expected, `${path}: ${name} blocks ${blocks}`);
      }
    }
    const end = api.memory.buffer.byteLength;
    assert.equal(api[name](end, 0), 0);
    assert.throws(() => api[name](end - 15, 1), WebAssembly.RuntimeError);
  }
}

if (paths.length) {
  const [control, auto, selected] = [paths[1], paths[3], paths[4]].map(path => b.readBinary(readFileSync(path)));
  const body = (mod, name) => {
    const { value } = b.getExportInfo(mod.getExport(name));
    return b.emitText(b.getFunctionInfo(mod.getFunction(value)).body);
  };
  const changed = Object.keys(kernels).filter(name => body(control, name) !== body(auto, name));
  assert.ok(changed.length, `${paths[3]} must change at least one kernel`);
  console.log(`${paths[3]} changed ${changed.join(", ")}`);
  for (const name of Object.keys(kernels)) {
    const measured = arch === "arm64" || name === "utf8NonLeading" || name === "hexCandidates";
    assert.ok(body(selected, name) === body(measured ? auto : control, name), `${paths[4]}: ${name} default schedule`);
  }
  selected.dispose();
  control.dispose();
  auto.dispose();
}

process.env.AS_SIMD_PROJECT_BYTE_SETS = "1";
const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
const get = index => m.local.get(index, b.v128);
const splat = value => m.i8x16.splat(m.i32.const(value));
const below = (index, value) => m.i8x16.lt_u(get(index), splat(value));
const masked = index => m.v128.and(get(index), splat(192));
const continuation = value => m.i8x16.eq(value, splat(128));
const rewriter = new ByteSetRewriter(m);
const invalid = m.v128.or(below(0, 128), continuation(m.local.tee(0, masked(0), b.v128)));
assert.equal(rewriter.rewrite(invalid), invalid, "a normalized tee cannot overwrite the saved raw source");
const different = m.v128.or(below(0, 128), continuation(masked(1)));
assert.equal(rewriter.rewrite(different), different, "different source vectors cannot be merged");
const original = m.v128.or(below(1, 128), continuation(m.local.tee(2, masked(1), b.v128)));
const rewritten = rewriter.rewrite(original);
assert.notEqual(rewritten, original, "a normalized tee into a separate local can be retained");
m.addFunction("retained", b.i32, b.i32, [b.v128, b.v128], m.block(null, [
  m.local.set(1, m.i8x16.splat(m.local.get(0, b.i32))),
  m.i32.or(m.i32.and(m.i8x16.bitmask(rewritten), m.i32.const(1)),
    m.i32.shl(m.i8x16.extract_lane_u(get(2), 0), m.i32.const(8))),
], b.i32));
m.addFunctionExport("retained", "retained");

const projections = {
  wrappingAdd: [() => m.i8x16.add(get(1), splat(51)), byte => (byte + 51) & 255],
  reverseSubtract: [() => m.i8x16.sub(splat(17), get(1)), byte => (17 - byte) & 255],
  andNot: [() => m.v128.andnot(splat(117), get(1)), byte => 117 & ~byte],
  xor: [() => m.v128.xor(get(1), splat(53)), byte => byte ^ 53],
  complement: [() => m.v128.not(get(1)), byte => 255 ^ byte],
  shiftLeft: [() => m.i8x16.shl(get(1), m.i32.const(9)), byte => (byte << 1) & 255],
  shiftUnsigned: [() => m.i8x16.shr_u(get(1), m.i32.const(9)), byte => byte >>> 1],
  shiftSigned: [() => m.i8x16.shr_s(get(1), m.i32.const(9)), byte => ((byte << 24) >> 25) & 255],
};
for (const [name, [input]] of Object.entries(projections)) {
  const mask = m.v128.or(m.i8x16.lt_u(input(), splat(48)), m.v128.and(
    m.i8x16.ge_u(input(), splat(48)), m.i8x16.lt_u(input(), splat(64)),
  ));
  const replacement = rewriter.rewrite(mask);
  assert.notEqual(replacement, mask, name);
  m.addFunction(name, b.i32, b.i32, [b.v128], m.block(null, [
    m.local.set(1, m.i8x16.splat(m.local.get(0, b.i32))),
    m.i32.and(m.i8x16.bitmask(replacement), m.i32.const(1)),
  ], b.i32));
  m.addFunctionExport(name, name);
}
assert.ok(m.validate());
const { instance: { exports: checked } } = await WebAssembly.instantiate(m.emitBinary());
for (let byte = 0; byte < 256; byte++) {
  assert.equal(checked.retained(byte), ((byte & 192) << 8) | Number(byte < 192));
  for (const [name, [, projectByte]] of Object.entries(projections)) {
    assert.equal(checked[name](byte), Number(projectByte(byte) < 64), `${name}: byte ${byte}`);
  }
}
m.dispose();
console.log("Byte classifiers matched all 256 values in every lane, both alignments, matched spans, and memory traps.");
