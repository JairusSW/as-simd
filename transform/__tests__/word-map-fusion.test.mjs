import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = "build/word-map-fusion-tests";
mkdirSync(dir, { recursive: true });
const path = `${dir}/input.ts`;
const source = (integer, offset = "usize(i) << 4", inline = false) => {
  const text = `
import { v128_swar } from "../../assembly/v128/fallback";

@inline function normalize(x: v128): v128 {
  const half = f32x4.mul(v128.or(v128.and(x, i32x4.splat(0x7fffff)), i32x4.splat(0x3f800000)), f32x4.splat(0.5));
  return f32x4.sub(half, f32x4.splat(0.75));
}

@inline function halve(x: v128): v128 {
  return i16x8.shr_s(x, 1);
}

export function scratch(): u64 { return v128_swar.take_hi(); }
export function resetScratch(): void { v128_swar(0, 0); }

export function pair(left: usize, right: usize, input: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(offset + left, ${integer ? "i8x16.add_sat_u(v128.load(offset + input), i8x16.splat(96))" :
      "normalize(v128.load(input + offset))"});
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(right + offset, v128.xor(v128.load(input + offset), i64x2.splat(0x5555)));
  }
}

export function pairBare(left: usize, right: usize, input: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; i++)
    v128.store(left + (usize(i) << 4), i8x16.add_sat_u(v128.load(input + (usize(i) << 4)), i8x16.splat(97)));
  for (let i: u32 = 0; i < blocks; i++)
    v128.store(right + (usize(i) << 4), v128.xor(v128.load(input + (usize(i) << 4)), i64x2.splat(0x5555)));
}

export function chain(p0: usize, right: usize, gain: usize, mix: usize, input: usize, salt: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(p0 + offset, ${integer ? "i8x16.add_sat_u(v128.load(input + offset), i8x16.splat(96))" :
      "normalize(v128.load(input + offset))"});
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(right + offset, v128.xor(v128.load(input + offset), i64x2.splat(0x5555)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(gain + offset, ${integer ? "i8x16.min_u(v128.load(p0 + offset), i8x16.splat(127))" :
      "f32x4.mul(v128.load(p0 + offset), f32x4.splat(1.25))"});
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(mix + offset, v128.xor(v128.xor(v128.load(right + offset), v128.load(gain + offset)),
      v128.load(salt + offset)));
  }
}

export function inPlace(dst: usize, side: usize, input: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, ${integer ? "i8x16.add_sat_u(v128.load(input + offset), i8x16.splat(96))" :
      "normalize(v128.load(input + offset))"});
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, ${integer ? "i8x16.min_u(v128.load(dst + offset), i8x16.splat(127))" :
      "f32x4.mul(v128.load(dst + offset), f32x4.splat(1.25))"});
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(side + offset, v128.xor(v128.load(dst + offset), v128.load(input + offset)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.xor(v128.load(dst + offset), v128.load(side + offset)));
  }
}

export function self(dst: usize, side: usize, input: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.xor(v128.load(dst + offset), v128.load(input + offset)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(side + offset, v128.xor(v128.load(dst + offset), v128.load(side + offset)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, v128.xor(v128.load(dst + offset), v128.load(side + offset)));
  }
}

export function signedChain(dst: usize, a: usize, b: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i16x8.add_sat_s(v128.load(a + offset), v128.load(b + offset)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, halve(v128.load(dst + offset)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i16x8.min_s(v128.load(dst + offset), i16x8.splat(11000)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i16x8.max_s(v128.load(dst + offset), i16x8.splat(-11000)));
  }
}
`.replaceAll("usize(i) << 4", offset);
  return inline ? text.replaceAll(`    const offset = ${offset};\n`, "").replace(/\boffset\b/g, `(${offset})`) : text;
};

async function build(mode, integer, offset, inline = false, target = "arm64") {
  const wasm = `${dir}/${mode}.wasm`, wat = `${dir}/${mode}.wat`;
  const env = { ...process.env, AS_SIMD_TARGET: target, AS_SIMD_ENGINE: "v8" };
  if (mode === "default" || mode.startsWith("inline") || mode.startsWith("offset-")) delete env.AS_SIMD_WORD_MAP_FUSION;
  else env.AS_SIMD_WORD_MAP_FUSION = mode === "control" ? "0" : "1";
  writeFileSync(path, source(integer, offset, inline));
  execFileSync("node_modules/.bin/asc", [path, "--config", "none", "-O3", "--disable", "simd",
    "--transform", "./transform", "-o", wasm, "-t", wat,
    ...(mode === "shared" ? ["--enable", "threads", "--sharedMemory", "--maximumMemory", "4"] : []),
  ], { env });
  const bytes = readFileSync(wasm);
  const { instance } = await WebAssembly.instantiate(bytes, { env: { abort() { throw Error("abort"); } } });
  const { memory } = instance.exports;
  const base = memory.grow(1) * 65536;
  const text = readFileSync(wat, "utf8");
  const body = kernel => new RegExp(`^ \\(func \\$\\S*\/${kernel} [^]*?\\n \\)`, "m").exec(text)?.[0] ?? "";
  const loops = kernel => (body(kernel).match(/\bloop \$/g) ?? []).length;
  return { api: instance.exports, base, loops, body, bytes };
}

for (const integer of [false, true]) {
  const [control, automatic, forced, shared] = await Promise.all(["control", "default", "forced", "shared"].map(mode => build(mode, integer)));
  assert.equal(control.loops("pair"), 2);
  assert.equal(automatic.loops("pair"), 3);
  assert.equal(control.loops("pairBare"), 2);
  assert.equal(automatic.loops("pairBare"), 3);
  assert.equal(forced.loops("pair"), 3);
  assert.equal(automatic.loops("signedChain"), 4);
  assert.equal(forced.loops("signedChain"), 5);
  assert.equal(shared.loops("pair"), 2);
  assert.equal(control.loops("chain"), 4);
  assert.equal(automatic.loops("chain"), 5);
  assert.equal(shared.loops("chain"), 4);
  assert.ok((control.body("chain").match(/\bi64\.load\b/g) ?? []).length >= 8);
  const fused = automatic.body("chain").split(/\n +loop \$/)[1];
  assert.equal((fused.match(/\bi64\.load\b/g) ?? []).length, 4);
  assert.equal((fused.split("i64.store")[0].match(/\bi64\.load\b/g) ?? []).length, 2);
  assert.equal((fused.match(/\bi64\.store\b/g) ?? []).length, 8);
  assert.equal(control.loops("inPlace"), 4);
  assert.equal(automatic.loops("inPlace"), 5);
  assert.equal(shared.loops("inPlace"), 4);
  const inPlace = automatic.body("inPlace").split(/\n +loop \$/)[1];
  assert.equal((inPlace.match(/\bi64\.load\b/g) ?? []).length, 2);
  assert.equal((inPlace.match(/\bi64\.store\b/g) ?? []).length, 4);
  assert.equal(control.loops("self"), 3);
  assert.equal(automatic.loops("self"), 4);
  assert.equal(shared.loops("self"), 3);
  const self = automatic.body("self").split(/\n +loop \$/)[1];
  assert.equal((self.match(/\bi64\.load\b/g) ?? []).length, 6);
  assert.equal((self.match(/\bi64\.store\b/g) ?? []).length, 4);

  const capacity = 65536;
  function run({ api, base }, offsets, blocks, kernel = "pair") {
    const data = new Uint8Array(api.memory.buffer, base, capacity);
    for (let i = 0; i < data.length; i++) data[i] = (54 + i * 19 + (i >> 7)) & 255;
    api.resetScratch();
    let trap = false;
    try {
      api[kernel](...offsets.map(offset => base + offset), blocks);
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      trap = true;
    }
    return { data: data.slice(), scratch: api.scratch(), trap };
  }

  for (const blocks of [0, 1, 3, 13, 65, 1023, 0xffffffff]) {
    const end = capacity - Math.min(blocks, 4096) * 16;
    for (const offsets of [[32771, 49011, 3], [3, 49011, 3], [32771, 32772, 3],
      [32771, 3, 3], [32771, 4, 3],
      [32771, 49011, end], [32771, 49011, end + 1], [end + 1, 49011, 3], [32771, end + 1, 3]]) {
      assert.deepEqual(run(automatic, offsets, blocks), run(control, offsets, blocks), `${blocks} ${offsets}`);
      assert.deepEqual(run(automatic, offsets, blocks, "inPlace"), run(control, offsets, blocks, "inPlace"),
        `in place ${blocks} ${offsets}`);
      assert.deepEqual(run(automatic, offsets, blocks, "self"), run(control, offsets, blocks, "self"),
        `self ${blocks} ${offsets}`);
      assert.deepEqual(run(forced, offsets, blocks, "signedChain"), run(control, offsets, blocks, "signedChain"),
        `signed chain ${blocks} ${offsets}`);
    }
  }
  for (const blocks of [0, 1, 3, 13, 65, 129, 0xffffffff]) {
    const end = capacity - Math.min(blocks, 4096) * 16;
    for (const offsets of [[16003, 25007, 33011, 41015, 3, 48017], [3, 25007, 33011, 41015, 3, 48017],
      [16003, 3, 33011, 41015, 3, 48017], [16003, 25007, 33011, 48017, 3, 48017],
      [16003, 16004, 33011, 41015, 3, 48017], [16003, 25007, 16003, 41015, 3, 48017],
      [16003, 25007, 33011, 41015, end + 1, 48017], [16003, end + 1, 33011, 41015, 3, 48017],
      [16003, 25007, 33011, end + 1, 3, 48017], [16003, 25007, 33011, 41015, 3, end + 1],
      [16003, 25007, 33011, 41015, 3, 16004]]) {
      assert.deepEqual(run(automatic, offsets, blocks, "chain"), run(control, offsets, blocks, "chain"),
        `chain ${blocks} ${offsets}`);
    }
  }

  for (const [mode, offset, inline] of [
    ["offset-right", "usize(i) * 16", false],
    ["offset-left", "usize(16) * usize(i)", false],
    ["inline", "usize(i) << 4", true],
    ["inline-mul", "usize(i) * 16", true],
  ]) {
    const equivalent = await build(mode, integer, offset, inline);
    assert.equal(equivalent.bytes.equals(automatic.bytes), true,
      `${mode} emits the same Wasm as shifted offsets`);
    for (const kernel of ["pair", "pairBare", "chain", "inPlace", "self", "signedChain"])
      assert.equal(equivalent.loops(kernel), automatic.loops(kernel), `${mode} ${kernel} loop shape`);
    for (const [kernel, pointers] of [
      ["pair", [32771, 49011, 3]],
      ["pairBare", [32771, 49011, 3]],
      ["inPlace", [32771, 32772, 3]],
      ["self", [32771, 49011, 3]],
      ["signedChain", [32771, 49011, 3]],
      ["chain", [16003, 25007, 33011, 41015, 3, 48017]],
    ]) {
      for (const blocks of [0, 3, 65, 0xffffffff])
        assert.deepEqual(run(equivalent, pointers, blocks, kernel), run(control, pointers, blocks, kernel),
          `${mode} ${kernel} ${blocks}`);
    }
  }

  const [x64Control, x64Auto, x64Forced] = await Promise.all(
    ["control", "default", "forced"].map(mode => build(mode, integer, undefined, false, "x64")));
  assert.equal(x64Auto.loops("pair"), x64Control.loops("pair"), "two stages stay separate by default");
  assert.equal(x64Forced.loops("pair"), x64Control.loops("pair") + 1);
  assert.equal(x64Auto.loops("self"), x64Control.loops("self") + 1, "short three-stage chain fuses");
  for (const kernel of ["chain", "inPlace"]) {
    assert.equal(x64Auto.loops(kernel), x64Control.loops(kernel) + (integer ? 1 : 0),
      `${kernel} selects by expanded stage cost`);
    assert.equal(x64Forced.loops(kernel), x64Control.loops(kernel) + 1);
  }
  assert.equal(x64Auto.loops("signedChain"), x64Control.loops("signedChain") + 1);
  for (const [kernel, pointers] of [
    ["pair", [32771, 49011, 3]],
    ["inPlace", [32771, 32772, 3]],
    ["self", [32771, 49011, 3]],
    ["signedChain", [32771, 49011, 3]],
    ["chain", [16003, 25007, 33011, 41015, 3, 48017]],
  ]) {
    for (const blocks of [0, 3, 65, 0xffffffff])
      assert.deepEqual(run(x64Auto, pointers, blocks, kernel), run(x64Control, pointers, blocks, kernel),
        `x64 ${kernel} ${blocks}`);
  }
}
console.log("Guarded word loops share loads and forward results while preserving overlap, scratch, and partial writes before traps.");
