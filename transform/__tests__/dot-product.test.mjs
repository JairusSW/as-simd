import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import {
  BaseByteDots, accumulateRelaxedByteDots, boundedByteLocals, fuseByteDifferences, fuseConstantBytePairs, fuseHalfwordFields,
  fuseNarrowByteDots, fusePairwiseProduct, relaxedByteDotAdd, splitByteDotLoop,
} from "../lib/dot-product.js";
import { fuseWidenedArithmetic } from "../lib/widened-arithmetic.js";

const m = new b.Module();
const input = m.local.get(0, b.v128);
const variants = [
  [m.i16x8.extend_low_i8x16_s(input), -128, 127],
  [m.i16x8.extend_high_i8x16_u(input), 0, 255],
  [input, -32768, 32767],
  [m.i16x8.splat(m.i32.const(-1)), -1, -1],
  [m.i16x8.splat(m.i32.const(1)), 1, 1],
];
for (const [left, lmin, lmax] of variants) {
  for (const [right, rmin, rmax] of variants) {
    for (const signed of [true, false]) {
      const product = m.i16x8.mul(left, right);
      const original = signed
        ? m.i32x4.extadd_pairwise_i16x8_s(product)
        : m.i32x4.extadd_pairwise_i16x8_u(product);
      const fused = fusePairwiseProduct(
        m,
        b.getExpressionInfo(original),
        original,
      );
      const preserved = [lmin, lmax].every((l) =>
        [rmin, rmax].every((r) => {
          const bits = (l * r) & 65535;
          return (signed ? (bits << 16) >> 16 : bits) === l * r;
        }),
      );
      assert.equal(fused !== original, preserved);
      if (preserved)
        assert.equal(b.getExpressionInfo(fused).op, b.DotSVecI16x8ToVecI32x4);
    }
  }
}
m.dispose();
console.log(
  "Dot product fusion preserved signed and unsigned intermediate overflow semantics.",
);

const dotFixture = (clobber, livePairs) => `
  (module
    (memory (export "memory") 1)
    (func (export "scan") (param $dst i32) (param $src i32)
      (local $a v128) (local $b v128) (local $lo v128) (local $hi v128)
      (v128.store (local.get $dst)
        (i32x4.add
          (i8x16.shuffle 0 1 2 3 8 9 10 11 16 17 18 19 24 25 26 27
            (local.tee $lo
              (i32x4.extadd_pairwise_i16x8_s
                (i16x8.extmul_low_i8x16_s
                  (local.tee $a (v128.load (local.get $src)))
                  (local.tee $b ${clobber
                    ? "(local.tee $a (v128.load offset=16 (local.get $src)))"
                    : "(v128.load offset=16 (local.get $src))"}))))
            (local.tee $hi
              (i32x4.extadd_pairwise_i16x8_s
                (i16x8.extmul_high_i8x16_s (local.get $a) (local.get $b)))))
          (i8x16.shuffle 4 5 6 7 12 13 14 15 20 21 22 23 28 29 30 31
            (local.get $lo) (local.get $hi))))
      ${livePairs ? `(v128.store offset=16 (local.get $dst) (local.get $lo))
        (v128.store offset=32 (local.get $dst) (local.get $hi))` : ""}
    )
  )
`;
for (const [clobber, livePairs, eligible] of [[false, false, true], [false, true, false], [true, false, false]]) {
  const module = b.parseText(dotFixture(clobber, livePairs));
  module.setFeatures(b.Features.SIMD128);
  const before = module.emitBinary();
  const dots = new BaseByteDots(module, false);
  dots.run();
  assert.equal(dots.rewrites, eligible ? 1 : 0);
  assert.ok(module.validate());
  const captures = [];
  for (const bytes of [before, module.emitBinary()]) {
    const { instance: { exports: api } } = await WebAssembly.instantiate(bytes);
    const data = new Uint8Array(api.memory.buffer);
    data.set(Uint8Array.from({ length: 32 }, (_, i) => i * 71));
    api.scan(64, 0);
    captures.push(data.slice(64, 112));
  }
  assert.deepEqual(captures[0], captures[1], "the original pair locals are observable");
  module.dispose();
}

const pairs = new b.Module();
const readPair = index => pairs.local.get(index, b.v128);
const pick = (value, parity) => {
  const bytes = Array.from({ length: 8 }, (_, i) => 2 * parity + i + (i & ~1));
  return pairs.i8x16.shuffle(value, readPair(4), [...bytes, ...bytes]);
};
const mulPair = (left, right, parity) =>
  pairs.i32x4.extmul_low_i16x8_s(pick(left, parity), pick(right, parity));
const product = (a, c, d, e, pickParity = 1) =>
  pairs.i32x4.add(mulPair(a, c, 0), mulPair(d, e, pickParity));
const swapped = product(readPair(0), readPair(1), readPair(1), readPair(0));
assert.equal(b.getExpressionInfo(fuseWidenedArithmetic(pairs, swapped)).op, b.DotSVecI16x8ToVecI32x4);
const nestedTee = product(pairs.local.tee(5, pairs.local.tee(0, readPair(3), b.v128), b.v128),
  readPair(1), readPair(0), readPair(1));
assert.equal(b.getExpressionInfo(fuseWidenedArithmetic(pairs, nestedTee)).op, b.DotSVecI16x8ToVecI32x4);
for (const rejected of [
  product(readPair(0), readPair(1), readPair(1), readPair(0), 0),
  product(readPair(0), readPair(1), readPair(1), readPair(2)),
  pairs.i32x4.add(mulPair(readPair(0), readPair(1), 0),
    pairs.i32x4.extmul_low_i16x8_u(pick(readPair(0), 1), pick(readPair(1), 1))),
  product(readPair(0), pairs.local.tee(0, readPair(1), b.v128), readPair(0), readPair(0)),
  product(readPair(0), pairs.local.tee(1, pairs.local.tee(0, readPair(2), b.v128), b.v128),
    readPair(0), readPair(1)),
]) assert.equal(fuseWidenedArithmetic(pairs, rejected), rejected);

const weighted = (coefficient) => pairs.i32x4.add(
  pairs.i32x4.mul(pairs.i32x4.extend_low_i16x8_s(pick(readPair(0), 0)),
    pairs.i32x4.splat(pairs.i32.const(coefficient))),
  pairs.i32x4.mul(pairs.i32x4.splat(pairs.i32.const(-32768)),
    pairs.i32x4.extend_high_i16x8_s(pick(readPair(0), 1))),
);
for (const coefficient of [-32769, -32768, 32767, 32768]) {
  const expr = weighted(coefficient);
  assert.equal(fuseWidenedArithmetic(pairs, expr) !== expr, coefficient >= -32768 && coefficient <= 32767);
}
pairs.dispose();

const fields = new b.Module();
fields.setFeatures(b.Features.SIMD128);
const word = value => fields.i32x4.splat(fields.i32.const(value));
const field = (half, bit, mask, local) => {
  const source = fields.local.get(local, b.v128);
  const lane = half ? fields.i32x4.shr_u(source, fields.i32.const(16)) : source;
  const masked = fields.v128.and(lane, word(mask));
  return bit ? fields.i32x4.shl(masked, fields.i32.const(bit)) : masked;
};
for (const [name, combine, left, right, eligible] of [
  ["surrogates", fields.v128.or, [0, 10, 0x3ff, 1], [1, 0, 0x3ff, 1], true],
  ["reversed", fields.v128.xor, [1, 8, 0x7ff, 1], [0, 0, 0xff, 1], true],
  ["carry", fields.i32x4.add, [0, 5, 0x7fff, 1], [1, 0, 0x7fff, 1], true],
  ["overlap", fields.v128.or, [0, 2, 0x3ff, 1], [1, 0, 0x3ff, 1], false],
  ["signed", fields.v128.or, [0, 12, 0xffff, 1], [1, 0, 0xfff, 1], false],
  ["largeWeight", fields.v128.or, [0, 15, 0x3ff, 1], [1, 0, 0x3ff, 1], false],
  ["differentInput", fields.v128.or, [0, 10, 0x3ff, 1], [1, 0, 0x3ff, 2], false],
]) {
  const original = combine(field(...left), field(...right));
  const fused = fuseHalfwordFields(fields, fields.copyExpression(original));
  assert.equal(b.getExpressionInfo(fused).op === b.DotSVecI16x8ToVecI32x4, eligible, name);
  for (const [suffix, body] of [["Ref", original], ["Opt", fused]]) {
    const fn = name + suffix;
    fields.addFunction(fn, b.i32, b.i32, [b.v128, b.v128], fields.block(null, [
      fields.local.set(1, fields.i32x4.splat(fields.local.get(0, b.i32))),
      fields.local.set(2, word(-1)),
      fields.i32x4.extract_lane(body, 0),
    ], b.i32));
    fields.addFunctionExport(fn, fn);
  }
}
assert.ok(fields.validate());
const { instance: { exports: api } } = await WebAssembly.instantiate(fields.emitBinary());
const samples = [0, 1, 0x3ff, 0x400, 0x7ff, 0x7fff, 0x8000, 0xd800, 0xdbff, 0xdc00, 0xdfff, 0xffff];
for (const a of samples) for (const c of samples) {
  const word = a | (c << 16);
  for (const key of Object.keys(api).filter(name => name.endsWith("Opt"))) {
    assert.equal(api[key](word), api[key.replace(/Opt$/, "Ref")](word), key);
  }
}
fields.dispose();
console.log("Halfword field packing matched the original operations on signed and unsigned boundaries.");

const differences = new b.Module();
const half = differences.i16x8;
const byteInput = () => differences.local.get(0, b.v128);
for (const [name, unsigned, scale, reversed, eligible] of [
  ["stereo", false, 1, false, true],
  ["gradient", true, 64, false, true],
  ["negative", false, -128, true, true],
  ["limit", true, 128, false, true],
  ["saturates", true, 129, false, false],
]) {
  const pair = [scale & 255, (scale >> 8) & 255, -scale & 255, (-scale >> 8) & 255];
  const weights = () => differences.v128.const([...pair, ...pair, ...pair, ...pair]);
  const extend = unsigned ? [half.extend_low_i8x16_u, half.extend_high_i8x16_u] :
    [half.extend_low_i8x16_s, half.extend_high_i8x16_s];
  const dots = extend.map(widen => reversed
    ? differences.i32x4.dot_i16x8_s(weights(), widen(byteInput()))
    : differences.i32x4.dot_i16x8_s(widen(byteInput()), weights()));
  const narrow = half.narrow_i32x4_s(dots[0], dots[1]);
  assert.equal(fuseByteDifferences(differences, narrow) !== narrow, eligible, name);
  assert.equal(fuseConstantBytePairs(differences, narrow) !== narrow, eligible, name);
}
for (const weightsFirst of [true, false]) {
  const zero = differences.v128.const(new Array(16).fill(0));
  const samples = differences.local.tee(1, differences.block(null, [
    differences.local.set(2, zero), half.splat(differences.i32.const(5)),
  ], b.v128), b.v128);
  const lowSamples = half.extend_low_i8x16_s(samples);
  const weights = differences.local.tee(2, half.splat(differences.i32.const(1)), b.v128);
  const [a, c] = weightsFirst ? [weights, lowSamples] : [lowSamples, weights];
  const narrow = half.narrow_i32x4_s(
    differences.i32x4.dot_i16x8_s(a, c),
    differences.i32x4.dot_i16x8_s(
      half.extend_high_i8x16_s(differences.local.get(1, b.v128)),
      differences.local.get(2, b.v128),
    ),
  );
  assert.equal(fuseConstantBytePairs(differences, narrow) !== narrow, !weightsFirst,
    "a coefficient read must see any intervening local write");
}
differences.dispose();

const accumulators = new b.Module();
accumulators.setFeatures(b.Features.SIMD128 | b.Features.RelaxedSIMD);
const words = accumulators.i32x4;
const read = index => accumulators.local.get(index, b.v128);
const table = Array.from({ length: 16 }, (_, i) => 127 - i * 8);
accumulators.addGlobal("magnitudes", b.v128, false, accumulators.v128.const(table));
const swizzle = lookup => accumulators.i8x16.swizzle(lookup, read(3));
const magnitudes = () => accumulators.v128.const(table);
const dot16 = accumulators.i16x8;
for (const local of [1, 4]) {
  const weights = accumulators.local.tee(2,
    swizzle(accumulators.local.tee(local, magnitudes(), b.v128)), b.v128);
  const narrow = dot16.narrow_i32x4_s(
    words.dot_i16x8_s(dot16.extend_low_i8x16_s(read(1)), dot16.extend_low_i8x16_s(weights)),
    words.dot_i16x8_s(dot16.extend_high_i8x16_s(read(1)), dot16.extend_high_i8x16_s(read(2))),
  );
  assert.equal(fuseNarrowByteDots(accumulators, narrow) !== narrow, local !== 1);
}
const factsFunction = accumulators.addFunction("localBounds", b.v128, b.none, [b.v128, b.v128, b.v128],
  accumulators.block(null, [
    accumulators.local.set(1, words.splat(accumulators.i32.const(0))),
    accumulators.local.set(1, magnitudes()),
    accumulators.local.set(2, magnitudes()),
    accumulators.local.set(2, read(0)),
  ]));
assert.deepEqual([...boundedByteLocals(accumulators, factsFunction)], [1, 3]);

for (const [name, accFirst, write, tableLookup, eligible] of [
  ["right", false, false, swizzle(accumulators.global.get("magnitudes", b.v128)), true],
  ["left", true, false, swizzle(accumulators.v128.const(table)), true],
  ["rightWithWrite", false, true, swizzle(accumulators.v128.const(table)), true],
  ["leftWithWrite", true, true, swizzle(accumulators.v128.const(table)), false],
  ["unsignedOutOfRange", true, false, swizzle(accumulators.v128.const([128, ...table.slice(1)])), false],
]) {
  const input = write ? accumulators.local.tee(1, read(2), b.v128) : read(2);
  const dot = relaxedByteDotAdd(accumulators, input, tableLookup, words.splat(accumulators.i32.const(0)));
  const original = accFirst ? words.add(read(1), dot) : words.add(dot, read(1));
  const optimized = accumulateRelaxedByteDots(accumulators, accumulators.copyExpression(original));
  assert.equal(b.getExpressionId(optimized) === b.SIMDTernaryId, eligible, name);
  for (const [suffix, expr] of [["Control", original], ["Candidate", optimized]]) {
    const fn = name + suffix;
    accumulators.addFunction(fn, b.i32, b.i32, [b.v128, b.v128, b.v128], accumulators.block(null, [
      accumulators.local.set(1, words.splat(accumulators.i32.const(0x7fffffff))),
      accumulators.local.set(2, accumulators.i8x16.splat(accumulators.i32.const(-128))),
      accumulators.local.set(3, accumulators.i8x16.splat(accumulators.local.get(0, b.i32))),
      words.extract_lane(expr, 0),
    ], b.i32));
    accumulators.addFunctionExport(fn, fn);
  }
}
assert.ok(accumulators.validate());
const { instance: { exports: accumulatorChecks } } = await WebAssembly.instantiate(accumulators.emitBinary());
for (const name of Object.keys(accumulatorChecks).filter(name => name.endsWith("Candidate"))) {
  for (let index = 0; index < 256; index++)
    assert.equal(accumulatorChecks[name](index), accumulatorChecks[name.replace(/Candidate$/, "Control")](index), name);
}
accumulators.dispose();

const split = new b.Module();
split.setFeatures(b.Features.SIMD128 | b.Features.RelaxedSIMD);
const s32 = split.i32;
const v32 = split.i32x4;
const readVec = index => split.local.get(index, b.v128);
const splat = value => split.i8x16.splat(s32.const(value));
for (const [name, readsSum, unknownWeights, exitsEarly, eligible] of [
  ["independent", false, false, false, true],
  ["readsSum", true, false, false, false],
  ["unknownWeights", false, true, false, false],
  ["exitsEarly", false, false, true, false],
]) {
  for (const optimized of [false, true]) {
    const count = () => split.local.get(0, b.i32);
    const inner = relaxedByteDotAdd(split, readVec(2), unknownWeights ? readVec(2) : splat(17), readVec(1));
    const outer = relaxedByteDotAdd(split, readsSum ? readVec(1) : splat(127), splat(125), inner);
    const body = [split.local.set(1, outer), split.local.set(0, s32.sub(count(), s32.const(1)))];
    if (exitsEarly) body.push(split.br("done", s32.eq(count(), s32.const(3))));
    const loop = split.loop("repeat", split.if(count(), split.block(null, [...body, split.br("repeat")])));
    const id = name + Number(optimized);
    const functionBody = loop => split.block(null, [
      split.local.set(1, v32.splat(s32.const(0x7fffffff))),
      split.local.set(2, v32.splat(s32.and(count(), s32.const(127)))),
      split.block("done", [loop]),
      v32.extract_lane(readVec(1), 0),
    ], b.i32);
    const fn = split.addFunction(id, b.i32, b.i32, [b.v128, b.v128], functionBody(loop));
    if (optimized) {
      const replacement = splitByteDotLoop(split, fn, loop);
      assert.equal(replacement !== loop, eligible, name);
      if (replacement !== loop) b._BinaryenFunctionSetBody(fn, functionBody(replacement));
    }
    split.addFunctionExport(id, id);
  }
}
assert.ok(split.validate());
const { instance: { exports: splitChecks } } = await WebAssembly.instantiate(split.emitBinary());
for (const name of Object.keys(splitChecks).filter(name => name.endsWith("1"))) {
  for (const count of [0, 1, 2, 3, 4, 17, 65, 262145])
    assert.equal(splitChecks[name](count), splitChecks[name.slice(0, -1) + "0"](count), name);
}
split.dispose();

const dir = "build/bounded-dot-test";
mkdirSync(dir, { recursive: true });
const fixture = dir + "/input.ts";
writeFileSync(fixture, `
const scratch = memory.data(64);
export function space(): usize { return scratch; }
export function exact(src: usize, dst: usize): void {
  const x = i16x8.extend_high_i8x16_u(v128.load(src));
  v128.store(dst, i32x4.dot_i16x8_s(i16x8(128,129,17,3,0,59,1,125), x));
}
export function paired(src: usize, dst: usize): void {
  const x = i16x8.extadd_pairwise_i8x16_u(v128.load(src));
  v128.store(dst, i32x4.dot_i16x8_s(x, i16x8(15,13,11,9,7,5,3,1)));
}
export function overflow(src: usize, dst: usize): void {
  const x = i16x8.extadd_pairwise_i8x16_u(v128.load(src));
  v128.store(dst, i32x4.dot_i16x8_s(x, i16x8(129,0,15,2,4,0,1,30)));
}
export function signed(src: usize, dst: usize): void {
  const x = i16x8.extadd_pairwise_i8x16_u(v128.load(src));
  v128.store(dst, i32x4.dot_i16x8_s(x, i16x8(-7,33,9,1,6,10,12,6)));
}
export function unbounded(src: usize, dst: usize): void {
  v128.store(dst, i32x4.dot_i16x8_s(v128.load(src), i16x8(15,13,11,9,7,5,3,1)));
}
${[
  ["byteMixed", "s", "-128, -127, 127, -128, -1, 14, 0, -1"],
  ["byteFullRange", "s", "129, -128, 256, 0, 0, -128, 129, -128", true],
  ["byteUnsignedLimit", "u", "128, -128, 0, -128, 128, 0, -127, 127", true],
  ["byteSaturateSigned", "s", "-128, -128, -128, -128, -128, -128, -128, -128"],
  ["byteSaturateUnsigned", "u", "-127, -2, 127, 2, -128, -1, 127, 127"],
].map(([name, lane, weights, named]) => `
export function ${name}(src: usize, dst: usize): void {
  const x = v128.load(src);
  ${named ? `const coefficients = i16x8(${weights});` : ""}
  v128.store(dst, i16x8.narrow_i32x4_s(
    i32x4.dot_i16x8_s(i16x8.extend_low_i8x16_${lane}(x), ${named ? "coefficients" : `i16x8(${weights})`}),
    i32x4.dot_i16x8_s(${named ? "coefficients" : `i16x8(${weights})`}, i16x8.extend_high_i8x16_${lane}(x)),
  ));
}`).join("\n")}
`);
const run = async (profile) => {
  const file = dir + "/" + profile;
  const native = profile === "native";
  execFileSync("node_modules/.bin/asc", [fixture, "--config", "none", "-O3",
    ...(native ? ["--enable", "simd"] : ["--disable", "simd", "--transform", "./transform"]),
    "-o", file + ".wasm", "-t", file + ".wat"], {
    env: {
      ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_WORD_ARITHMETIC: "1",
      AS_SIMD_WORD_BOUNDED_DOT: profile === "auto" ? "1" : "0",
      AS_SIMD_WORD_BYTE_DOT: profile === "auto" ? "1" : "0",
    },
  });
  const { instance } = await WebAssembly.instantiate(readFileSync(file + ".wasm"), {
    env: { abort() { throw Error("abort"); } },
  });
  return instance.exports;
};
const [native, control, auto] = await Promise.all(["native", "control", "auto"].map(run));
const autoText = readFileSync(dir + "/auto.wat", "utf8");
const controlText = readFileSync(dir + "/control.wat", "utf8");
assert.match(autoText, /i64\.const 8388737\b/);
assert.doesNotMatch(controlText, /i64\.const 8388737\b/);
assert.match(autoText, /i64\.const 9187484524924141439\b/);
assert.doesNotMatch(controlText, /i64\.const 9187484524924141439\b/);
assert.match(autoText, /i64\.const 9223302215718895616\b/);
assert.doesNotMatch(controlText, /i64\.const 9223302215718895616\b/);
let state = 0x4da1fd21;
for (let trial = 0; trial < 512; trial++) {
  const bytes = Uint8Array.from({ length: 16 }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return trial === 0 ? 255 : trial === 1 ? 0 : trial === 2 ? 128 : state >>> 24;
  });
  for (const kernel of ["exact", "paired", "overflow", "signed", "unbounded", "byteMixed",
    "byteFullRange", "byteUnsignedLimit", "byteSaturateSigned", "byteSaturateUnsigned"]) {
    const output = [native, control, auto].map(api => {
      const src = api.space(), dst = src + 2;
      const memory = new Uint8Array(api.memory.buffer);
      memory.set(bytes, src);
      api[kernel](src, dst);
      return memory.slice(dst, dst + 16);
    });
    assert.deepEqual(output[2], output[0], kernel);
    assert.deepEqual(output[1], output[0], kernel);
  }
}
console.log("Packed bounded dots match native SIMD, including overflow and signed coefficients.");
