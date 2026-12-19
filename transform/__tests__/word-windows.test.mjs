import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = "build/word-window-tests";
mkdirSync(dir, { recursive: true });
const portableSource = "corpora/byte-windows/index.ts";
const portablePlain = dir + "/portable-plain.wasm";
const portableDefault = dir + "/portable-default.wasm";
const portableWat = dir + "/portable-default.wat";
const portableEnv = { ...process.env };
for (const key of ["AS_SIMD_TARGET", "AS_SIMD_ENGINE", "AS_SIMD_NATIVE_WINDOWS"]) delete portableEnv[key];
execFileSync("node_modules/.bin/asc", [portableSource, "--config", "none", "--enable", "simd", "-O3",
  "-o", portablePlain]);
execFileSync("node_modules/.bin/asc", [portableSource, "--config", "none", "--enable", "simd", "-O3",
  "--transform", "./transform", "-o", portableDefault, "-t", portableWat], { env: portableEnv });
assert.equal(readFileSync(portableWat, "utf8").match(/loop .*as-simd-native-windows/g)?.length, 3);
for (const range of [[], ["--large"]])
  execFileSync(process.execPath, ["corpora/byte-windows/check-native.mjs", ...range,
    portablePlain, portableDefault], { stdio: "inherit" });

const binarySource = "corpora/byte-windows/binary-morphology.ts";
const nativeBinary = dir + "/binary-native.wasm";
const packedBinary = dir + "/binary-packed.wasm";
const packedBinaryWat = dir + "/binary-packed.wat";
execFileSync("node_modules/.bin/asc", [binarySource, "--config", "none", "--enable", "simd", "-O3", "-o", nativeBinary]);
execFileSync("node_modules/.bin/asc", [binarySource, "--config", "none", "--disable", "simd", "-O3",
  "--transform", "./transform", "-o", packedBinary, "-t", packedBinaryWat],
{ env: { ...process.env, AS_SIMD_WORD_BINARY_MORPHOLOGY: "2" } });
assert.equal(new Set(readFileSync(packedBinaryWat, "utf8").match(/BinaryMorphology\d+/g)).size, 2);
execFileSync(process.execPath, ["corpora/byte-windows/check-native.mjs", nativeBinary, packedBinary], { stdio: "inherit" });

const cursorSource = dir + "/cursor-locals.ts";
writeFileSync(cursorSource, `
export function namedByteMinimum(dst: usize, src: usize, count: u32): u32 {
  let input = src;
  let output = dst;
  while (count--) {
    const first = v128.load(input);
    const middle = v128.load(input, 1);
    const last = v128.load(input, 2);
    const pair = i8x16.min_u(last, middle);
    v128.store(output, i8x16.min_u(first, pair));
    input += 16;
    output += 16;
  }
  return u32(output) * 59 + u32(input) * 23 + count;
}
`);
const cursorNative = dir + "/cursor-native.wasm";
const cursorPacked = dir + "/cursor-packed.wasm";
const cursorWat = dir + "/cursor-packed.wat";
execFileSync("node_modules/.bin/asc", [cursorSource, "--config", "none", "--enable", "simd", "-O3", "-o", cursorNative]);
const cursorEnv = { ...process.env };
for (const key of ["AS_SIMD_TARGET", "AS_SIMD_ENGINE", "AS_SIMD_WORD_WINDOWS"]) delete cursorEnv[key];
execFileSync("node_modules/.bin/asc", [cursorSource, "--config", "none", "--disable", "simd", "-O3",
  "--transform", "./transform", "-o", cursorPacked, "-t", cursorWat], { env: cursorEnv });
const cursorFunctions = readFileSync(cursorWat, "utf8").split(/\n \(func /);
const namedCursor = cursorFunctions.find(form => form.startsWith(`$${cursorSource.slice(0, -3)}/namedByteMinimum `));
assert.ok(namedCursor);
assert.match(namedCursor, /__as_simd_wordsWindow\d+/);
assert.doesNotMatch(namedCursor, /\bcall\b/);
for (const bounds of ["--bands", "--large"])
  execFileSync(process.execPath, ["corpora/byte-windows/check-native.mjs", bounds, cursorNative, cursorPacked],
    { stdio: "inherit" });

const unused = dir + "/unused-window-load.ts";
writeFileSync(unused, `
export function run(dst: usize, src: usize, count: u32): void {
  while (count--) {
    const unused = v128.load(src, 3);
    const first = v128.load(src);
    const middle = v128.load(src, 1);
    const last = v128.load(src, 2);
    v128.store(dst, i8x16.max_u(first, i8x16.max_u(last, middle)));
    src += 16;
    dst += 16;
  }
}
`);
const unusedWat = dir + "/unused-window-load.wat";
const unusedWasm = dir + "/unused-window-load.wasm";
execFileSync("node_modules/.bin/asc", [unused, "--config", "none", "--runtime", "stub", "--disable", "simd", "-O3",
  "--transform", "./transform", "-o", unusedWasm, "-t", unusedWat], { env: cursorEnv });
assert.doesNotMatch(readFileSync(unusedWat, "utf8"), /__as_simd_wordsWindow\d+/);
const { instance: { exports: unusedLoad } } = await WebAssembly.instantiate(readFileSync(unusedWasm), {
  env: { abort() { throw Error("AssemblyScript abort"); } },
});
const unusedBase = unusedLoad.memory.grow(1) * 65536;
const unusedBytes = new Uint8Array(unusedLoad.memory.buffer, unusedBase, 16);
unusedBytes.fill(42);
assert.throws(() => unusedLoad.run(unusedBase, unusedLoad.memory.buffer.byteLength - 18, 1), WebAssembly.RuntimeError);
assert.ok(unusedBytes.every(byte => byte === 42));

for (const [input, mode] of [
  [binarySource, "mask4"],
  ["corpora/byte-windows/binary-morphology-hand.ts", "stream4"],
]) {
  const wasm = dir + "/binary-" + mode + ".wasm";
  const wat = dir + "/binary-" + mode + ".wat";
  execFileSync("node_modules/.bin/asc", [input, "--config", "none", "--enable", "simd", "-O3",
    "--transform", "./transform", "-o", wasm, "-t", wat],
  { env: { ...process.env, AS_SIMD_NATIVE_BINARY_MORPHOLOGY: mode } });
  const lowered = readFileSync(wat, "utf8");
  assert.equal(lowered.match(/loop .*as-simd-native-windows/g)?.length, 2);
  if (mode === "mask4") assert.match(lowered, /i8x16\.bitmask/);
  execFileSync(process.execPath, ["corpora/byte-windows/check-native.mjs", nativeBinary, wasm], { stdio: "inherit" });
}
const differingThreshold = dir + "/binary-differing-threshold.ts";
writeFileSync(differingThreshold, readFileSync(binarySource, "utf8").replace("splat(63)", "splat(62)"));
const differingWasm = dir + "/binary-differing-threshold.wasm";
const differingWat = dir + "/binary-differing-threshold.wat";
execFileSync("node_modules/.bin/asc", [differingThreshold, "--config", "none", "--enable", "simd", "-O3",
  "--transform", "./transform", "-o", differingWasm, "-t", differingWat],
{ env: { ...process.env, AS_SIMD_NATIVE_BINARY_MORPHOLOGY: "stream4" } });
assert.equal(readFileSync(differingWat, "utf8").match(/loop .*as-simd-native-windows/g)?.length, 1);

const source = dir + "/input.ts";
writeFileSync(
  source,
  `
import { v128_swar } from "../../assembly/v128/fallback";
import {
  i8x16_swar, i16x8_swar, i32x4_swar,
  remember_i8x16_high, remember_i16x8_high, remember_i32x4_high,
} from "../../assembly/v128/lanes";
export function high(): u64 { return v128_swar.take_hi(); }
export function laneHigh(): u64 { return i8x16_swar.take_hi(); }
export function halfwordHigh(): u64 { return i16x8_swar.take_hi(); }
export function wordHigh(): u64 { return i32x4_swar.take_hi(); }
export function prime(): void {
  v128_swar(0, 0x1234);
  remember_i8x16_high(0x5678);
  remember_i16x8_high(0x9abc);
  remember_i32x4_high(0xdef0);
}
export function window(dst: usize, src: usize): void {
  v128.store(dst, i8x16.max_u(i8x16.max_u(v128.load(src, 4), v128.load(src, 5)), v128.load(src, 6)));
}
export function oddWindow(dst: usize, src: usize): void {
  v128.store(dst, i8x16.min_u(i8x16.min_u(v128.load(src), v128.load(src, 2)), v128.load(src, 7)));
}
export function compare(dst: usize, a: usize, b: usize): void {
  v128.store(dst, i8x16.max_u(v128.load(a), v128.load(b)));
  v128.store(dst, i8x16.min_u(v128.load(a), v128.load(b)), 16);
}
export function wideByte(dst: usize, src: usize): void {
  v128.store(dst, i8x16.min_u(
    i8x16.min_u(i8x16.min_u(v128.load(src), v128.load(src, 1)), v128.load(src, 2)),
    i8x16.min_u(v128.load(src, 3), v128.load(src, 4)),
  ));
}
export function wideHalfword(dst: usize, src: usize): void {
  v128.store(dst, i16x8.max_s(
    i16x8.max_s(i16x8.max_s(i16x8.max_s(v128.load(src), v128.load(src, 2)), v128.load(src, 4)),
      i16x8.max_s(v128.load(src, 6), v128.load(src, 8))),
    i16x8.max_s(v128.load(src, 10), v128.load(src, 12)),
  ));
}
export function wideWord(dst: usize, src: usize): void {
  v128.store(dst, i32x4.min_u(
    i32x4.min_u(i32x4.min_u(v128.load(src, 4), v128.load(src, 8)),
      i32x4.min_u(v128.load(src, 12), v128.load(src, 16))),
    i32x4.min_u(i32x4.min_u(v128.load(src, 20), v128.load(src, 24)),
      i32x4.min_u(i32x4.min_u(v128.load(src, 28), v128.load(src, 32)), v128.load(src, 36))),
  ));
}
`,
);

async function compile(mode, shared = false) {
  const name = shared ? "shared" : mode;
  const out = dir + "/" + name + ".wasm";
  execFileSync(
    "node_modules/.bin/asc",
    [
      source,
      "--config",
      "none",
      "--disable",
      "simd",
      "--runtime",
      "stub",
      "--transform",
      "./transform",
      "-O3",
      "-o",
      out,
      ...(shared
        ? ["--enable", "threads", "--sharedMemory", "--maximumMemory", "4"]
        : []),
    ],
    {
      env: {
        ...process.env,
        AS_SIMD_WORD_IMMEDIATE_OFFSETS: "1",
        AS_SIMD_WORD_BYTE_EXTREMA: "1",
        AS_SIMD_WORD_WINDOWS: mode,
      },
    },
  );
  const bytes = readFileSync(out);
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(bytes);
  return { api, bytes };
}

function run({ api }) {
  const base = api.memory.grow(1) * 65536;
  const mem = new Uint8Array(api.memory.buffer);
  const read = (offset) => BigInt.asUintN(64, offset());
  const pattern = Uint8Array.from(
    { length: 64 },
    (_, i) => (i * 97 + 109) & 255,
  );
  const test = (name, offsets, extremum) => {
    for (const dst of [base, base + 13, base + 40]) {
      mem.set(pattern, base);
      const expected = pattern.slice();
      expected.set(
        Uint8Array.from({ length: 16 }, (_, i) =>
          extremum(...offsets.map((offset) => pattern[i + offset])),
        ),
        dst - base,
      );
      api[name](dst, base);
      assert.deepEqual(mem.slice(base, base + 64), expected);
    }
  };
  test("window", [4, 5, 6], Math.max);
  test("oddWindow", [0, 2, 7], Math.min);

  for (let i = 0; i < 24; i++) mem[mem.length - 24 + i] = (i * 229 + 31) & 255;
  const tail = mem.slice(-24);
  const packed = (bytes) =>
    new DataView(bytes.buffer, bytes.byteOffset, 8).getBigUint64(0, true);
  const goodFirst = packed(tail.slice(16));
  const goodTwo = packed(
    Uint8Array.from({ length: 8 }, (_, i) =>
      Math.max(tail[15 + i], tail[16 + i]),
    ),
  );
  for (const [addr, high, laneHigh] of [
    [mem.length - 19, 0x1234n, 0x5678n],
    [mem.length - 20, goodFirst, 0x5678n],
    [mem.length - 21, goodTwo, goodTwo],
  ]) {
    api.prime();
    assert.throws(() => api.window(base, addr), WebAssembly.RuntimeError);
    assert.equal(read(api.high), high);
    assert.equal(read(api.laneHigh), laneHigh);
  }
  api.prime();
  assert.throws(
    () => api.window(mem.length - 8, base),
    WebAssembly.RuntimeError,
  );
  assert.deepEqual(mem.slice(-24), tail);
  assert.equal(read(api.high), read(api.laneHigh));

  const a = base + 1,
    b = base + 18,
    dst = base + 35;
  for (let pair = 0; pair < 65536; pair += 16) {
    for (let i = 0; i < 16; i++) {
      mem[a + i] = (pair + i) & 255;
      mem[b + i] = (pair + i) >>> 8;
    }
    api.compare(dst, a, b);
    for (let i = 0; i < 16; i++) {
      assert.equal(mem[dst + i], Math.max(mem[a + i], mem[b + i]));
      assert.equal(mem[dst + 16 + i], Math.min(mem[a + i], mem[b + i]));
    }
  }
}

const baseline = await compile("0");
const direct = await compile("direct");
const window = await compile("1");
assert.notDeepEqual(direct.bytes, baseline.bytes);
assert.notDeepEqual(window.bytes, direct.bytes);
for (const variant of [baseline, direct, window, await compile("1", true)])
  run(variant);

const wider = [baseline, await compile("wide-tree"), await compile("wide-load"), await compile("wide-tree", true)];
for (const variant of wider) variant.api.memory.grow(1);
const initial = Uint8Array.from({ length: 128 }, (_, i) => (i * 229 + 94) & 255);
for (const [kernel, lastReadable] of [["wideByte", 108], ["wideHalfword", 100], ["wideWord", 76]]) {
  for (const src of [0, 5, ...Array.from({ length: 16 }, (_, i) => lastReadable + i - 5)]) {
    for (const dst of [0, 3, 64, 119]) {
      const outputs = wider.map(({ api }) => {
        const start = api.memory.buffer.byteLength - initial.length;
        const bytes = new Uint8Array(api.memory.buffer, start);
        bytes.set(initial);
        api.prime();
        let trapped = false;
        try {
          api[kernel](start + dst, start + src);
        } catch (error) {
          assert.ok(error instanceof WebAssembly.RuntimeError);
          trapped = true;
        }
        return [trapped, bytes.slice(), api.high(), api.laneHigh(), api.halfwordHigh(), api.wordHigh()];
      });
      for (const actual of outputs.slice(1))
        assert.deepEqual(actual, outputs[0], `${kernel} ${src} ${dst}`);
    }
  }
}
console.log(
  "Byte windows preserved aliasing, scratch words at each trapping load, shared memory and all unsigned byte comparisons.",
);

const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
for (const fixture of ["wide", "stream-swar-live"]) {
  const native = `${dir}/${fixture}-native.wasm`;
  const streamed = `${dir}/${fixture}-streamed.wasm`;
  const wat = `${dir}/${fixture}-streamed.wat`;
  const flags = [`corpora/byte-windows/${fixture}.ts`, "--config", "none", "--use", "HAND=0", "-O3", "--runtime", "stub"];
  execFileSync("node_modules/.bin/asc", [...flags, "--enable", "simd", "-o", native]);
  execFileSync("node_modules/.bin/asc",
    [...flags, "--disable", "simd", "--transform", "./transform", "-o", streamed, "-t", wat], {
      env: {
        ...cleanEnv, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "wago",
        ...(fixture === "stream-swar-live" ? { AS_SIMD_WORD_WINDOWS: "stream" } : {}),
      },
    });
  assert.match(readFileSync(wat, "utf8"), /__as_simd_wordsWindow\d+/);
  execFileSync(process.execPath, ["corpora/byte-windows/check-native.mjs", "--wide", native, streamed],
    { stdio: "inherit" });
}
