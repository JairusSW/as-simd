import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { armBitselect, fuseMaskedStore, maskedExtremum, VectorReductionRewriter } from "../lib/vector-reduction.js";
import { foldExtremaThreshold } from "../lib/extrema-threshold.js";

function rewrite(a, c, mask, expected, maskedExpected = expected) {
  const m = b.parseText(`(module (func $clamp (param v128 v128) (result v128)
    (v128.bitselect ${a} ${c} ${mask})))`);
  const original = b.getFunctionInfo(m.getFunction("clamp")).body;
  const result = new VectorReductionRewriter(m).fuseExtremum(original);
  if (expected === null) assert.equal(result, original);
  else assert.equal(b.getExpressionInfo(result).op, expected);
  const xor = `(v128.xor ${c} ${a})`;
  for (const bits of [`${xor} ${mask}`, `${mask} ${xor}`]) {
    const delta = b.parseText(`(module (func $blend (param v128 v128) (result v128)
      (v128.xor ${c} (v128.and ${bits}))))`);
    const blend = b.getFunctionInfo(delta.getFunction("blend")).body;
    const fused = maskedExtremum(delta, blend);
    if (maskedExpected === null) assert.equal(fused, blend);
    else assert.equal(b.getExpressionInfo(fused).op, maskedExpected);
    delta.dispose();
  }
  m.dispose();
}
const a = "(local.get 0)",
  c = "(local.get 1)";
for (const [wat, op] of [
  ["i8x16", "I8x16"],
  ["i16x8", "I16x8"],
  ["i32x4", "I32x4"],
]) {
  for (const pred of ["lt", "le", "gt", "ge"])
    for (const sign of ["u", "s"]) {
      const mask = `(${wat}.${pred}_${sign} ${a} ${c})`;
      const smaller = pred.startsWith("l");
      const names = ["Min", "Max"].map(
        (p) => b[p + sign.toUpperCase() + "Vec" + op],
      );
      rewrite(a, c, mask, names[smaller ? 0 : 1]);
      rewrite(c, a, mask, names[smaller ? 1 : 0]);
    }
}
const cmp = `(i16x8.lt_s ${a} ${c})`;
rewrite(a, "(local.tee 1 (local.tee 0 (v128.not (local.get 1))))", cmp, null);
rewrite(a, c, `(f32x4.lt ${a} ${c})`, b.PMinVecF32x4);
rewrite(a, c, `(i16x8.sub_sat_u ${a} ${c})`, null);
rewrite(a, c, `(i8x16.gt_u ${a} ${a})`, null);

function positiveDifference(left, right, expected, max) {
  const m = b.parseText(`(module (func $delta (param v128 v128 v128) (result v128)
    (v128.and ${left} ${right})))`);
  const original = b.getFunctionInfo(m.getFunction("delta")).body;
  const fused = new VectorReductionRewriter(m).fusePositiveDifference(original);
  if (expected === undefined) {
    assert.equal(fused, original);
  } else {
    let info = b.getExpressionInfo(fused);
    if (info.id === b.BlockId) info = b.getExpressionInfo(info.children.at(-1));
    assert.equal(info.op, expected);
    if (max !== undefined) assert.equal(b.getExpressionInfo(info.left).op, max);
  }
  m.dispose();
}
for (const [wat, op] of [["i8x16", "I8x16"], ["i16x8", "I16x8"], ["i32x4", "I32x4"]]) {
  const subtract = `(${wat}.sub ${a} ${c})`;
  for (const sign of ["u", "s"]) {
    const saturating = sign === "u" && wat !== "i32x4";
    const result = b[(saturating ? "SubSatUVec" : "SubVec") + op];
    const max = saturating ? undefined : b["Max" + sign.toUpperCase() + "Vec" + op];
    for (const relation of ["lt", "le", "gt", "ge"]) {
      const less = relation.startsWith("l");
      const ordered = `(${wat}.${relation}_${sign} ${less ? c : a} ${less ? a : c})`;
      positiveDifference(subtract, ordered, result, max);
      positiveDifference(ordered, subtract, result, max);
      positiveDifference(subtract, `(${wat}.${relation}_${sign} ${less ? a : c} ${less ? c : a})`);
    }
  }
}
positiveDifference(`(i8x16.sub ${a} ${c})`, `(i16x8.gt_u ${a} ${c})`);
positiveDifference(`(i8x16.gt_u ${a} ${c})`, `(i8x16.sub (local.tee 0 (local.get 2)) ${c})`);
positiveDifference(`(i8x16.sub ${a} (local.tee 1 (local.tee 0 (local.get 2))))`, `(i8x16.gt_u ${a} ${c})`);
positiveDifference(`(i16x8.le_s (local.tee 1 (local.get 2)) ${a})`, `(i16x8.sub ${a} ${c})`,
  b.SubVecI16x8, b.MaxSVecI16x8);
positiveDifference(`(i8x16.lt_u (local.tee 1 (local.get 2)) ${a})`, `(i8x16.sub ${a} ${c})`,
  b.SubSatUVecI8x16);

const splat = (lanes, count, value) => `(v128.const ${lanes}${(" " + value).repeat(count)})`;
for (const bits of [8, 16, 32]) {
  const lanes = `i${bits}x${128 / bits}`;
  const vector = value => splat(lanes, 128 / bits, value);
  for (const sign of ["s", "u"]) for (const relation of ["lt", "le", "gt", "ge"]) {
    const compare = { lt: (x, y) => x < y, le: (x, y) => x <= y,
      gt: (x, y) => x > y, ge: (x, y) => x >= y }[relation];
    const middle = sign === "s" ? 0 : 2 ** (bits - 1);
    for (const reversed of [false, true]) for (const extrema of ["min", "max"]) {
      for (const delta of [-1, 0, 1]) for (const boundFirst of [false, true]) {
        const bound = middle + delta;
        const clamp = `(${lanes}.${extrema}_${sign} ${boundFirst ? `${vector(bound)} ${a}` : `${a} ${vector(bound)}`})`;
        const pair = reversed ? `${vector(middle)} ${clamp}` : `${clamp} ${vector(middle)}`;
        const m = b.parseText(`(module (func $mask (param v128) (result v128) (${lanes}.${relation}_${sign} ${pair})))`);
        const original = b.getFunctionInfo(m.getFunction("mask")).body;
        const folded = foldExtremaThreshold(m, original);
        const run = x => reversed ? compare(middle, x) : compare(x, middle);
        const same = [-2, -1, 0, 1, 2].every(d => run(middle + d) === run(Math[extrema](middle + d, bound)));
        assert.equal(folded !== original, same, `${lanes} ${sign} ${relation} ${extrema} ${delta} ${reversed}`);
        if (same) assert.equal(b.getExpressionId(b.getExpressionInfo(folded)[reversed ? "right" : "left"]), b.LocalGetId);
        m.dispose();
      }
    }
  }
}
for (const [lanes, count, upper, minimum] of [
  ["i8x16", 16, 127, -128], ["i16x8", 8, 32767, -32768], ["i32x4", 4, 2147483647, -2147483648],
]) {
  const op = lanes[0].toUpperCase() + lanes.slice(1);
  const vector = value => splat(lanes, count, value);
  const threshold = vector(upper - 1);
  rewrite(vector(upper), a, `(${lanes}.gt_s ${a} ${threshold})`, b["MinSVec" + op], null);
  rewrite(a, vector(upper - 2), `(${lanes}.le_s ${a} ${threshold})`, null);
  rewrite(vector(minimum), a, `(${lanes}.gt_s ${a} ${vector(upper)})`, null);
  rewrite(a, vector(minimum), `(${lanes}.le_s ${vector(minimum + 1)} ${a})`, b["MaxSVec" + op], null);
}
const maxFinite = splat("i32x4", 4, 126);
const overflow = splat("i32x4", 4, 127);
rewrite(overflow, a, `(i32x4.lt_u ${maxFinite} ${a})`, b.MinUVecI32x4, null);

const out = "build/lane-clamp-tests";
mkdirSync(out, { recursive: true });
writeFileSync(`${out}/adjacent.ts`, `
export function clamp(dst: usize, src: usize): void {
  const codes = v128.load(src);
  const overflow = i32x4.gt_u(codes, i32x4.splat(126));
  v128.store(dst, v128.bitselect(i32x4.splat(127), codes, overflow));
}
`);
execFileSync("node_modules/.bin/asc", [`${out}/adjacent.ts`, "--config", "none", "--enable", "simd",
  "-O3", "--transform", "./transform", "-o", `${out}/adjacent.wasm`, "-t", `${out}/adjacent.wat`], {
  env: { ...process.env, AS_SIMD_LANE_CLAMP: "1" },
});
assert.match(readFileSync(`${out}/adjacent.wat`, "utf8"), /i32x4\.min_u/);
const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(`${out}/adjacent.wasm`));
const base = api.memory.grow(1) * 65536;
const lanes = new Uint32Array(api.memory.buffer, base, 8);
for (const values of [[0, 126, 127, 128], [0x80000000, 0xffffffff, 125, 1]]) {
  lanes.set(values);
  api.clamp(base + 16, base);
  assert.deepEqual(Array.from(lanes.subarray(4)), values.map(value => Math.min(value, 127)));
}

// A repeated local read must still see the original value after evaluating y.
const zero = "(v128.const i32x4 0 0 0 0)";
const changed = b.parseText(`(module (func $blend (param v128 v128) (result v128)
  (v128.xor ${a} (v128.and (v128.xor ${a} (local.tee 1 (local.tee 0 ${zero})))
    (i32x4.lt_u ${a} ${c})))))`);
const original = b.getFunctionInfo(changed.getFunction("blend")).body;
assert.equal(maskedExtremum(changed, original), original);
changed.dispose();

function maskedStore(maskIndex, addr, matches) {
  const m = b.parseText(`(module (memory 1)
    (func $keep (param v128 v128 v128) (result v128)
      (local.set ${maskIndex} (i16x8.lt_s (local.get 0) (local.get 1)))
      (v128.store ${addr}
        (v128.or (v128.and (local.get ${maskIndex}) (local.get 1))
          (v128.andnot (local.get 0) (local.get ${maskIndex}))))
      (local.get ${maskIndex})))`);
  const body = b.getFunctionInfo(m.getFunction("keep")).body;
  assert.equal(fuseMaskedStore(m, body), matches);
  if (matches) {
    const {children} = b.getExpressionInfo(body);
    assert.equal(b.getExpressionInfo(b.getExpressionInfo(children[0]).value).op, b.LtSVecI16x8);
    assert.equal(b.getExpressionInfo(b.getExpressionInfo(children[1]).value).op, b.MaxSVecI16x8);
    assert.equal(b.getExpressionInfo(children[2]).index, maskIndex);
  }
  m.dispose();
}
maskedStore(2, "(i32.const 16)", true);
maskedStore(0, "(i32.const 16)", false);
maskedStore(2, "(block (result i32) (local.set 0 (local.get 1)) (i32.const 16))", false);

function armBlend(expression, expected) {
  const m = b.parseText(`(module (func $blend (param v128 v128 v128) (result v128) ${expression}))`);
  const original = b.getFunctionInfo(m.getFunction("blend")).body;
  const result = armBitselect(m, original);
  assert.equal(result !== original, expected);
  m.dispose();
}
const maskRead = "(local.get 2)";
const saveMask = "(local.tee 2 (i16x8.lt_s (local.get 0) (local.get 1)))";
armBlend(`(v128.or (v128.and ${a} ${saveMask}) (v128.andnot ${c} ${maskRead}))`, true);
armBlend(`(v128.or (v128.and ${a} ${saveMask}) (v128.andnot (local.tee 2 ${c}) ${maskRead}))`, false);
armBlend(`(v128.xor ${c} (v128.and ${maskRead} (v128.xor ${a} ${c})))`, true);
armBlend(`(v128.xor ${c} (v128.and ${maskRead} (v128.xor (local.tee 2 ${a}) ${c})))`, false);

// Compare the complete memory image for a second active run after a neutral span.
const streams = [];
for (const width of [8, 16, 32]) {
  const laneCount = 128 / width;
  const builtin = `i${width}x${laneCount}`;
  for (const sign of ["s", "u"]) for (const op of ["min", "max"]) {
    const pivot = sign === "s" ? -(2 ** (width - 2)) : 2 ** (width - 1);
    const bounds = Array.from({ length: laneCount }, (_, lane) => pivot + 7 * lane);
    const literals = bounds.map(value => value >= 2 ** (width - 1) ? value - 2 ** width : value);
    streams.push({
      name: `clamp_${width}_${op}_${sign}`, width, unsigned: sign === "u", bounds,
      expr: `${builtin}.${op}_${sign}(v128.load(ptr), ${builtin}(${literals.join(", ")}))`,
      input: (bound, lane, dirty) => bound + (op === "min" ? 1 : -1) * (dirty ? 1 : -1) * (lane % 5),
      scalar: Math[op],
    });
  }
}
for (const [op, compare] of Object.entries({
  lt: (x, y) => x < y, le: (x, y) => x <= y, gt: (x, y) => x > y, ge: (x, y) => x >= y,
})) {
  for (const bound of [0, 95, 255]) for (const reversed of [false, true]) {
    const operands = ["v128.load(ptr)", `i8x16.splat(${bound > 127 ? bound - 256 : bound})`];
    if (reversed) operands.reverse();
    streams.push({
      name: `compare_${op}_${bound}_${Number(reversed)}`, width: 8, unsigned: true, bounds: [bound],
      expr: `i8x16.${op}_u(${operands.join(", ")})`,
      input: (_, lane, dirty) => dirty ? lane & 255 : (lane % 3 === 0 ? 0 : 255),
      scalar: (value, limit) => (reversed ? compare(limit, value) : compare(value, limit)) ? 255 : 0,
    });
  }
}
writeFileSync(`${out}/fixed-extrema.ts`, streams.map(({ name, expr }) => `
export function ${name}(ptr: usize, blocks: u32): void {
  while (blocks--) {
    v128.store(ptr, ${expr});
    ptr += 16;
  }
}`).join("\n"));
execFileSync("node_modules/.bin/asc", [`${out}/fixed-extrema.ts`, "--config", "none", "--enable", "simd",
  "-O3", "--transform", "./transform", "-o", `${out}/fixed-extrema.wasm`, "-t", `${out}/fixed-extrema.wat`], {
  env: { ...process.env, AS_SIMD_RESUME_FIXED_POINT: "1" },
});
const fixedWat = readFileSync(`${out}/fixed-extrema.wat`, "utf8");
assert.match(fixedWat, /loop .*as-simd-fixed-runs-scan/);
assert.match(fixedWat, /i64x2\.shl/);
for (const width of [8, 16, 32]) for (const sign of ["s", "u"]) for (const op of ["min", "max"]) {
  const name = `clamp_${width}_${op}_${sign}`;
  const body = fixedWat.split(new RegExp(`\\n \\(func \\$[^\\s]*?/${name} `))[1]?.split("\n (func ")[0];
  assert.match(body ?? "", /loop .*as-simd-fixed-runs-scan/, name);
  const opposite = op === "min" ? "max" : "min";
  assert.match(body, new RegExp(`i${width}x${128 / width}\\.${opposite}_${sign}`), name);
}
const { instance: { exports: fixed } } = await WebAssembly.instantiate(readFileSync(`${out}/fixed-extrema.wasm`));
const fixedBase = fixed.memory.grow(2) * 65536 + 3;
const blocks = 4097;
const memory = new Uint8Array(fixed.memory.buffer, fixedBase, blocks * 16);
const data = new DataView(memory.buffer, memory.byteOffset, memory.byteLength);
for (const { name, width, unsigned, bounds, input, scalar } of streams) {
  const kind = `${unsigned ? "Uint" : "Int"}${width}`;
  const lanesPerBlock = 128 / width;
  const expected = new (globalThis[`${kind}Array`])(blocks * lanesPerBlock);
  for (let lane = 0; lane < expected.length; lane++) {
    const bound = bounds[lane % bounds.length];
    const block = Math.floor(lane / lanesPerBlock);
    const value = input(bound, lane, block < 5 || (block >= 2001 && block < 2034) || block === blocks - 1);
    data[`set${kind}`](lane * width / 8, value, true);
    expected[lane] = scalar(value, bound);
  }
  fixed[name](fixedBase, blocks);
  assert.deepEqual(memory, new Uint8Array(expected.buffer), name);
}
