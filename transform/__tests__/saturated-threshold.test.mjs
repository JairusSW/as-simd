import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { foldSaturatedThreshold, packedComparisonThreshold, saturatedThreshold, translateSaturatedThreshold } from "../lib/saturated-threshold.js";
import { foldExtremaThreshold, foldSelectedLabelThreshold } from "../lib/extrema-threshold.js";
import { VectorMapFusion } from "../lib/map-fusion.js";
import { VectorOptimizer } from "../lib/optimizer.js";

{
  const m = new b.Module();
  const value = m.local.get(0, b.v128);
  const predicates = {
    gt: (left, right) => left > right, ge: (left, right) => left >= right,
    lt: (left, right) => left < right, le: (left, right) => left <= right,
  };
  for (const [bits, lanes] of [[8, m.i8x16], [16, m.i16x8]]) for (const signed of [false, true]) {
    const minimum = signed ? -(2 ** (bits - 1)) : 0, maximum = minimum + 2 ** bits - 1;
    for (const bound of [minimum, minimum + 1, -1, 0, 1, maximum - 1, maximum]) {
      if (bound < minimum || bound > maximum) continue;
      const literal = lanes.splat(m.i32.const(bound));
      for (const [relation, compare] of Object.entries(predicates)) for (const swapped of [false, true]) {
        const expression = lanes[relation + (signed ? "_s" : "_u")](...(swapped ? [literal, value] : [value, literal]));
        const plan = packedComparisonThreshold(m, expression);
        if (bound === minimum && ((swapped && (relation === "le" || relation === "gt")) ||
            (!swapped && (relation === "lt" || relation === "ge")))) {
          assert.equal(plan, undefined);
          continue;
        }
        assert.equal(plan.input, value);
        assert.equal(plan.bits, bits);
        assert.equal(plan.signed, signed);
        for (const x of [minimum, bound - 1, bound, bound + 1, maximum].filter(x => x >= minimum && x <= maximum)) {
          assert.equal(plan.greater ? x > plan.cutoff : x <= plan.cutoff, swapped ? compare(bound, x) : compare(x, bound));
        }
      }
    }
  }
  m.dispose();
}

// For monotone predicates, checking both endpoints and both sides of the
// adjusted boundary covers every input. Sweep all byte cutoffs and biases.
for (const signed of [false, true]) {
  const first = signed ? -128 : 0, last = first + 255;
  for (const above of [false, true]) for (const subtract of [false, true]) {
    const compare = above ? (x, y) => x > y : (x, y) => x >= y;
    for (let cutoff = first; cutoff <= last; cutoff++) for (let bias = first; bias <= last; bias++) {
      const translated = translateSaturatedThreshold(8, signed, above, cutoff, bias, subtract);
      if (translated === undefined) continue;
      const boundary = translated + Number(above);
      for (const input of [first, boundary - 1, boundary, last]) {
        const changed = Math.min(last, Math.max(first, input + (subtract ? -bias : bias)));
        assert.equal(compare(input, translated), compare(changed, cutoff));
      }
    }
  }
}

const splat = value => `(i8x16.splat (i32.const ${value}))`;
const lane = "(local.get 0)";
const byteMask = `(i8x16.gt_u ${lane} ${splat(23)})`;
const halfwordMask = `(i16x8.gt_s ${lane} (i16x8.splat (i32.const 7)))`;
for (const [label, compare, on, off, cutoff, mask, invert, fold] of [
  ["unsigned", "gt_u", 230, 5, 127, byteMask, false, true],
  ["signed", "lt_s", 230, 5, 0, byteMask, false, true],
  ["inverted", "ne", 230, 5, 230, byteMask, true, true],
  ["wider mask", "eq", 230, 5, 230, halfwordMask, false, true],
  ["raw mask", "eq", 230, 5, 230, lane, false, false],
  ["raw sign bit", "eq", 135, 7, 135, lane, false, true],
  ["raw inverted sign bit", "ne", 135, 7, 135, lane, false, true],
  ["same result", "gt_u", 230, 5, 0, byteMask, false, false],
]) {
  const expression = `(i8x16.${compare} (v128.bitselect ${splat(on)} ${splat(off)} ${mask}) ${splat(cutoff)})`;
  const wasm = b.parseText(`(module (func $gate (param v128) (result v128) ${expression}))`);
  const { body } = b.getFunctionInfo(wasm.getFunction("gate"));
  const result = foldSelectedLabelThreshold(wasm, body);
  assert.equal(result !== body, fold, label);
  if (fold) {
    assert.doesNotMatch(b.emitText(result), /bitselect/);
    assert.equal(b.getExpressionId(result), invert ? b.UnaryId : b.BinaryId);
  }
  wasm.dispose();
}
{
  const wasm = b.parseText(`(module (func $gate (param v128) (result v128)
    (i16x8.eq (v128.bitselect (i16x8.splat (i32.const 7)) (i16x8.splat (i32.const 0)) ${byteMask})
      (i16x8.splat (i32.const 7)))))`);
  const { body } = b.getFunctionInfo(wasm.getFunction("gate"));
  assert.equal(foldSelectedLabelThreshold(wasm, body), body, "byte masks cannot select whole halfwords");
  wasm.dispose();
}
const clipped = `(i8x16.min_u ${splat(240)} (i8x16.max_u ${lane} ${splat(16)}))`;
for (const [predicate, signed, cutoff, swapped, expected] of [
  ["eq", false, 240, false, "ge_u"],
  ["ne", false, 16, true, "gt_u"],
  ["eq", false, 100, true, "eq"],
  ["ne", false, 241, false, undefined],
  ["ge_s", false, 100, false, undefined],
  ["eq", true, -100, true, "le_s"],
  ["ne", true, 100, false, "lt_s"],
]) {
  const clamp = signed ? `(i8x16.max_s ${splat(-100)} (i8x16.min_s ${lane} ${splat(100)}))` : clipped;
  const args = swapped ? `${splat(cutoff)} ${clamp}` : `${clamp} ${splat(cutoff)}`;
  const wasm = b.parseText(`(module (func $gate (param v128) (result v128) (i8x16.${predicate} ${args})))`);
  const { body } = b.getFunctionInfo(wasm.getFunction("gate"));
  const result = foldExtremaThreshold(wasm, body);
  if (expected) {
    assert.match(b.emitText(result), new RegExp(`i8x16\\.${expected}\\b`));
    assert.doesNotMatch(b.emitText(result), /i8x16\.(?:min|max)_[su]/);
  } else assert.equal(result, body, args);
  wasm.dispose();
}

const raised = `(i8x16.add_sat_u ${lane} ${splat(24)})`;
for (const [expression, folds] of [
  [`(i8x16.gt_u ${raised} ${splat(200)})`, true],
  [`(i8x16.le_u ${raised} ${splat(20)})`, false],
  [`(i8x16.gt_u ${raised} ${splat(255)})`, false],
  [`(i8x16.eq ${raised} ${splat(255)})`, true],
  [`(i8x16.ne ${splat(255)} ${raised})`, true],
  [`(i8x16.eq ${raised} ${splat(120)})`, false],
  [`(i8x16.gt_s ${raised} ${splat(100)})`, false],
  [`(i8x16.gt_u (i8x16.sub_sat_u ${splat(120)} ${lane}) ${splat(10)})`, false],
]) {
  const wasm = b.parseText(`(module (func $gate (param v128) (result v128) ${expression}))`);
  const { body } = b.getFunctionInfo(wasm.getFunction("gate"));
  assert.equal(foldSaturatedThreshold(wasm, body) !== body, folds, expression);
  wasm.dispose();
}

const x = "(local.get 0)", y = "(local.get 1)";
for (const [instruction, sign, reverse, expected] of [
  ["ne", "u", true, "gt_u"],
  ["eq", "u", false, "le_u"],
  ["gt_u", "u", true, undefined],
  ["le_u", "s", false, undefined],
  ["eq", "s", false, "eq"],
  ["ne", "s", true, "ne"],
  ["gt_s", "s", true, "lt_s"],
  ["le_s", "s", true, "ge_s"],
  ["lt_s", "u", false, undefined],
]) {
  const difference = `(i8x16.sub_sat_${sign} ${x} ${y})`;
  const operands = reverse ? `${splat(0)} ${difference}` : `${difference} ${splat(0)}`;
  const wasm = b.parseText(`(module (func $gate (param v128 v128) (result v128) (i8x16.${instruction} ${operands})))`);
  const { body } = b.getFunctionInfo(wasm.getFunction("gate"));
  const result = foldSaturatedThreshold(wasm, body);
  if (expected) assert.match(b.emitText(result), new RegExp(`i8x16\\.${expected}\\b`));
  else assert.equal(result, body, operands);
  wasm.dispose();
}

const module = b.parseText(`(module (memory 1)
  (func $render (param i32) (result v128)
    (i8x16.sub_sat_u (v128.load (local.get 0)) ${splat(32)}))
  (func $gate (param i32) (result v128)
    (i8x16.ge_u ${splat(32)} (v128.load (local.get 0)))))`);
const render = b.getFunctionInfo(module.getFunction("render")).body;
const gate = b.getFunctionInfo(module.getFunction("gate")).body;
const plan = saturatedThreshold(module, gate, render);
assert.equal(plan.cutoff, 64);
assert.equal(plan.greater, false);
assert.equal(b.getExpressionId(plan.input), b.LoadId);
assert.equal(saturatedThreshold(module, gate, gate), undefined);
module.dispose();

// The map optimizer forwards the residual into the mask before the
// difference rule runs. Only the original overlap path needs to clip.
const stagedAddress = pointer => `(i32.add (local.get $${pointer}) (i32.shl (local.get $i) (i32.const 4)))`;
const stagedLoad = pointer => `(v128.load ${stagedAddress(pointer)})`;
const stage = (label, value) => `
  (local.set $i (i32.const 0))
  (loop $${label} (if (i32.lt_u (local.get $i) (local.get $n))
    (then
      (v128.store ${stagedAddress("dst")} ${value})
      (local.set $i (i32.add (local.get $i) (i32.const 1)))
      (br $${label}))))`;
const staged = b.parseText(`(module (memory (export "memory") 1)
  (func (export "gate") (param $dst i32) (param $a i32) (param $b i32) (param $n i32) (local $i i32)
    ${stage("difference", `(i8x16.sub_sat_u ${stagedLoad("a")} ${stagedLoad("b")})`)}
    ${stage("predicate", `(i8x16.ne ${stagedLoad("dst")} ${splat(0)})`)}))`);
staged.setFeatures(b.Features.SIMD128);
const plain = staged.emitBinary();
const map = new VectorMapFusion(staged, true);
map.run();
assert.equal(map.rewrites, 1);
new VectorOptimizer(staged, true).run();
assert.ok(staged.validate());
assert.match(staged.emitText(), /i8x16\.gt_u/);
assert.equal(staged.emitText().match(/i8x16\.sub_sat_u/g).length, 1);
const loadModule = async source => (await WebAssembly.instantiate(source)).instance.exports;
const implementations = [await loadModule(plain), await loadModule(staged.emitBinary())];
for (const args of [[1024, 128, 512, 16], [129, 128, 512, 16], [1024, 65520, 512, 16]]) {
  const runs = implementations.map(api => {
    const memory = new Uint8Array(api.memory.buffer);
    for (let i = 0; i < memory.length; i++) memory[i] = i * 11 + (i >> 3);
    let trapped = false;
    try { api.gate(...args); } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      trapped = true;
    }
    return [trapped, memory.slice()];
  });
  assert.deepEqual(...runs);
}
staged.dispose();

// In SIMD-free mode, also check a captured predicate, a raw sign bit,
// and a mixed-width mask that selects only part of a halfword.
{
  const dir = "build/label-threshold-tests";
  mkdirSync(dir, { recursive: true });
  const source = `${dir}/input.ts`;
  writeFileSync(source, `
    export function captured(dst: usize, src: usize, unused: usize, blocks: u32): void {
      for (let i: u32 = 0; i < blocks; ++i) {
        const mask = i16x8.gt_s(v128.load(src + (i << 4)), i16x8.splat(0));
        v128.store(dst + (i << 4), i8x16.eq(i8x16.splat(3),
          v128.bitselect(i8x16.splat(3), i8x16.splat(9), mask)));
      }
    }
    export function signOnly(dst: usize, src: usize, unused: usize, blocks: u32): void {
      for (let i: u32 = 0; i < blocks; ++i) {
        v128.store(dst + (i << 4), i16x8.eq(i16x8.splat(-32761),
          v128.bitselect(i16x8.splat(-32761), i16x8.splat(7), v128.load(src + (i << 4)))));
      }
    }
    export function partial(dst: usize, src: usize, unused: usize, blocks: u32): void {
      for (let i: u32 = 0; i < blocks; ++i) {
        const mask = i8x16.gt_s(v128.load(src + (i << 4)), i8x16.splat(0));
        v128.store(dst + (i << 4), i16x8.eq(i16x8.splat(0x0101),
          v128.bitselect(i16x8.splat(0x0101), i16x8.splat(0), mask)));
      }
    }
  `);
  const files = ["plain", "control", "folded"].map(name => `${dir}/${name}.wasm`);
  const flags = [source, "--config", "none", "-O3", "--exportRuntime"];
  execFileSync("node_modules/.bin/asc", [...flags, "--enable", "simd", "-o", files[0]]);
  for (const [index, fold] of ["0", "1"].entries()) {
    execFileSync("node_modules/.bin/asc", [...flags, "--disable", "simd", "--transform", "./transform", "-o", files[index + 1]], {
      env: { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8", AS_SIMD_SELECTED_LABEL_THRESHOLD: fold },
    });
  }
  assert.notDeepEqual(readFileSync(files[1]), readFileSync(files[2]));
  execFileSync(process.execPath, ["corpora/check.mjs", ...files], { stdio: "inherit" });
}

// Preserve exact masks for wrapping intervals and count each member once.
{
  const dir = "build/interval-union-tests";
  mkdirSync(dir, { recursive: true });
  const source = `${dir}/input.ts`;
  writeFileSync(source, `
    export function byteMask(src: usize): i32 {
      const x = v128.load(src);
      return i8x16.bitmask(v128.or(i8x16.lt_u(i8x16.sub(x, i8x16.splat(-6)), i8x16.splat(9)),
        i8x16.eq(i8x16.splat(73), x)));
    }
    export function halfwordMask(src: usize): i32 {
      const x = v128.load(src);
      return i16x8.bitmask(v128.or(i16x8.eq(x, i16x8.splat(32)),
        i16x8.le_u(i16x8.sub(x, i16x8.splat(9)), i16x8.splat(4))));
    }
    export function countWords(src: usize): u32 {
      const x = v128.load(src);
      return popcnt<u32>(i32x4.bitmask(v128.or(i32x4.ge_u(i32x4.splat(7), i32x4.add(i32x4.splat(2), x)),
        i32x4.eq(x, i32x4.splat(0)))));
    }
  `);
  const files = ["plain", "control", "folded"].map(name => `${dir}/${name}.wasm`);
  const flags = [source, "--config", "none", "-O3", "--exportRuntime"];
  execFileSync("node_modules/.bin/asc", [...flags, "--enable", "simd", "-o", files[0]]);
  for (const [index, fold] of ["0", "1"].entries()) {
    execFileSync("node_modules/.bin/asc", [...flags, "--disable", "simd", "--transform", "./transform",
      "-o", files[index + 1]], { env: { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8",
      AS_SIMD_WORD_INTERVAL_UNION: fold } });
  }
  assert.notDeepEqual(readFileSync(files[1]), readFileSync(files[2]));
  for (const file of files) {
    const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
      env: { abort() { throw Error("AssemblyScript abort"); } },
    });
    const base = api.__pin(api.__new(32, 1));
    for (const [width, name, samples, matches] of [
      [1, "byteMask", Array.from({ length: 256 }, (_, i) => i), x => x >= 250 || x <= 2 || x === 73],
      [2, "halfwordMask", [0, 1, 8, 9, 10, 11, 12, 13, 14, 31, 32, 33, 256, 32768, 65535],
        x => x >= 9 && x <= 13 || x === 32],
      [4, "countWords", [0, 1, 4, 5, 6, 0x7fffffff, 0x80000000, 0xfffffffd, 0xfffffffe, 0xffffffff],
        x => x >= 0xfffffffe || x <= 5],
    ]) {
      for (const address of [base, base + 1]) for (const [i] of samples.entries()) {
        const lanes = 16 / width;
        const input = Buffer.from(api.memory.buffer, address, 16);
        let expected = 0;
        for (let lane = 0; lane < lanes; ++lane) {
          const value = samples[(i + lane * 7) % samples.length];
          input.writeUIntLE(value, lane * width, width);
          if (matches(value)) expected += name === "countWords" ? 1 : 1 << lane;
        }
        assert.equal(api[name](address), expected, `${file} ${name} case ${i}`);
      }
    }
  }
}
