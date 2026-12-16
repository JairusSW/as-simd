import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = "build/word-saturation";
mkdirSync(dir, { recursive: true });
const source = dir + "/input.ts";
writeFileSync(
  source,
  `
import { lane, uniformSaturation } from "../../assembly/v128/word-memory";

export function sat8(dst: usize, a: usize, b: usize): void {
  v128.store(dst, i8x16.add_sat_u(v128.load(a), v128.load(b)));
}
export function sat16(dst: usize, a: usize, b: usize): void {
  v128.store(dst, i16x8.add_sat_u(v128.load(a), v128.load(b)));
}

export function sub8(dst: usize, a: usize, b: usize): void {
  v128.store(dst, i8x16.sub_sat_u(v128.load(a), v128.load(b)));
}

export function sub16(dst: usize, a: usize, b: usize): void {
  v128.store(dst, i16x8.sub_sat_u(v128.load(a), v128.load(b)));
}

export function uniform8(dst: usize, src: usize, value: u32): void {
  const bound = u64(value) * 0x0101010101010101;
  const lo = load<u64>(src), hi = load<u64>(src, 8);
  const add = uniformSaturation<u8, i32>(lo, hi, bound);
  store<u64>(dst, add);
  store<u64>(dst, lane.take_hi(), 8);
  const sub = uniformSaturation<u8, bool>(lo, hi, bound);
  store<u64>(dst, sub, 16);
  store<u64>(dst, lane.take_hi(), 24);
}

export function uniform16(dst: usize, src: usize, value: u32): void {
  const bound = u64(value) * 0x0001000100010001;
  const lo = load<u64>(src), hi = load<u64>(src, 8);
  const add = uniformSaturation<u16, i32>(lo, hi, bound);
  store<u64>(dst, add);
  store<u64>(dst, lane.take_hi(), 8);
  const sub = uniformSaturation<u16, bool>(lo, hi, bound);
  store<u64>(dst, sub, 16);
  store<u64>(dst, lane.take_hi(), 24);
}
`,
);
async function compile(setting) {
  const out = dir + "/" + setting + ".wasm";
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
    ],
    { env: { ...process.env, AS_SIMD_WORD_LANE_ALGEBRA: "1", AS_SIMD_WORD_SATURATING_ADDS: setting } },
  );
  const bytes = readFileSync(out);
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(bytes, {
    env: {
      abort() {
        throw Error("abort");
      },
    },
  });
  const ptr = api.memory.grow(1) * 65536 + 1;
  return { api, bytes, ptr, memory: new DataView(api.memory.buffer) };
}

const baseline = await compile("0");
const candidate = await compile("1");
assert.notDeepEqual(candidate.bytes, baseline.bytes);
const cases = [baseline, candidate];
for (let pair = 0; pair < 65536; pair += 16) {
  for (const { api, ptr, memory } of cases) {
    for (let lane = 0; lane < 16; lane++) {
      const x = (pair + lane) & 255;
      // XOR permutes the right input for each left input and varies both
      // operands between adjacent lanes while visiting every byte pair.
      memory.setUint8(ptr + lane, x);
      memory.setUint8(ptr + 17 + lane, ((pair + lane) >>> 8) ^ x);
    }
    api.sat8(ptr + 35, ptr, ptr + 17);
    api.uniform8(ptr + 52, ptr, pair >>> 8);
    api.sub8(ptr + 84, ptr, ptr + 17);
    for (let lane = 0; lane < 16; lane++) {
      const x = (pair + lane) & 255;
      const bound = pair >>> 8;
      const y = bound ^ x;
      assert.equal(
        memory.getUint8(ptr + 35 + lane),
        Math.min(255, x + y),
      );
      assert.equal(memory.getUint8(ptr + 52 + lane), Math.min(255, x + bound));
      assert.equal(memory.getUint8(ptr + 68 + lane), Math.max(0, x - bound));
      assert.equal(memory.getUint8(ptr + 84 + lane), Math.max(0, x - y));
    }
  }
}
let state = 0x63617272;
function next() {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return state & 65535;
}
const edge = [0, 1, 0x7fff, 0x8000, 0xfffe, 0xffff];
for (let i = 0; i < 16000; i++) {
  const x = Array.from({ length: 8 }, (_, lane) =>
    i < edge.length ? edge[(i + lane) % edge.length] : next(),
  );
  const y = Array.from({ length: 8 }, (_, lane) =>
    i < edge.length ? edge[(i + 3 * lane) % edge.length] : next(),
  );
  for (const { api, ptr, memory } of cases) {
    for (let lane = 0; lane < 8; lane++) {
      memory.setUint16(ptr + 2 * lane, x[lane], true);
      memory.setUint16(ptr + 17 + 2 * lane, y[lane], true);
    }
    api.sat16(ptr + 35, ptr, ptr + 17);
    api.uniform16(ptr + 52, ptr, y[0]);
    api.sub16(ptr + 84, ptr, ptr + 17);
    for (let lane = 0; lane < 8; lane++) {
      assert.equal(
        memory.getUint16(ptr + 35 + 2 * lane, true),
        Math.min(65535, x[lane] + y[lane]),
      );
      assert.equal(memory.getUint16(ptr + 52 + 2 * lane, true), Math.min(65535, x[lane] + y[0]));
      assert.equal(memory.getUint16(ptr + 68 + 2 * lane, true), Math.max(0, x[lane] - y[0]));
      assert.equal(memory.getUint16(ptr + 84 + 2 * lane, true), Math.max(0, x[lane] - y[lane]));
    }
  }
}
console.log(
  "General and uniform unsigned add/sub saturation matched every byte pair and 128,000 halfword pairs each.",
);

const pcmSource = "corpora/saturating-mix/packed/plain.ts";
const pcmFlags = [pcmSource, "--config", "none", "-O3", "--exportRuntime"];
const native = dir + "/plain.wasm";
const streamed = dir + "/streamed.wasm";
const wat = dir + "/streamed.wat";
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));
execFileSync("node_modules/.bin/asc", [...pcmFlags, "--enable", "simd", "-o", native], { env: cleanEnv });
execFileSync("node_modules/.bin/asc",
  [...pcmFlags, "--disable", "simd", "--transform", "./transform", "-o", streamed, "-t", wat], {
    env: { ...cleanEnv, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "wago" },
  });
const assembly = readFileSync(wat, "utf8");
assert.match(assembly, /__as_simd_wordsSatStream\d+/);
assert.match(assembly, /i32.const 268435456/);
execFileSync(process.execPath, ["corpora/saturating-mix/packed/check.mjs", dir, "--stream", "streamed"], {
  stdio: "inherit",
});
execFileSync(process.execPath, ["corpora/stream-order/traps.mjs", "--large-groups", native, streamed], {
  stdio: "inherit",
});

const namedFlags = ["corpora/saturating-mix/packed/named.ts", "--config", "none", "--runtime", "stub", "-O3"];
const namedNative = dir + "/named-native.wasm";
execFileSync("node_modules/.bin/asc", [...namedFlags, "--enable", "simd", "-o", namedNative], { env: cleanEnv });
const namedVariants = ["split-word", "split-staged", "split-pair", "split-wide"].map(schedule => {
  const wasm = dir + "/named-" + schedule + ".wasm";
  const wat = dir + "/named-" + schedule + ".wat";
  execFileSync("node_modules/.bin/asc", [...namedFlags, "--disable", "simd", "--transform", "./transform", "-o", wasm, "-t", wat], {
    env: { ...cleanEnv, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "wago", AS_SIMD_WORD_SAT_STREAM: schedule },
  });
  // The named and in-place forms use the packed helper. An unused load
  // remains in the ordered loop because it can still trap.
  const code = readFileSync(wat, "utf8");
  const functions = code.split("\n (func ");
  const body = name => functions.find(text => text.split(" ", 1)[0].endsWith("/" + name));
  const helper = /__as_simd_wordsSatStream\d+/;
  assert.match(body("namedMix"), helper);
  assert.match(body("inPlaceDifference"), helper);
  assert.doesNotMatch(body("mixWithUnusedLoad"), helper);
  return wasm;
});
execFileSync(process.execPath, [
  "corpora/stream-order/traps.mjs", "--large-groups",
  "--kernels=namedMix,inPlaceDifference", namedNative, ...namedVariants,
], { stdio: "inherit" });
for (const wasm of [namedNative, ...namedVariants]) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(wasm));
  const base = api.memory.grow(1) * 65536;
  // Both operands fit, but the unused load goes past the end.
  const destination = new Uint8Array(api.memory.buffer, base, 16);
  destination.fill(0x55);
  assert.throws(() => api.mixWithUnusedLoad(base, base + 65504, base + 128, 1), WebAssembly.RuntimeError);
  assert.ok(destination.every(byte => byte === 0x55));
}
