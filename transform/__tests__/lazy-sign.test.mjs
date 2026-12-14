import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = "build/lazy-sign-tests";
mkdirSync(dir, { recursive: true });
const input = `${dir}/input.ts`;
writeFileSync(input, `
export function conditional(dst: usize, src: usize): i32 {
  let mask = -1;
  const value = i8x16.eq(v128.load(src), i8x16.splat(42));
  if ((mask = i8x16.bitmask(value)) != 0) {
    store<i32>(dst, mask);
    return mask + 7;
  }
  store<i32>(dst, mask - 1);
  return mask - 5;
}

export function rawConditional(dst: usize, src: usize): i32 {
  let mask = -1;
  if ((mask = i16x8.bitmask(v128.load(src))) != 0) {
    store<i32>(dst, mask);
    return mask + 7;
  }
  store<i32>(dst, mask - 1);
  return mask - 5;
}

export function stop(src: usize, blocks: u32, dst: usize): i32 {
  let mask = -1;
  while (blocks--) {
    const value = i8x16.eq(v128.load(src), i8x16.splat(42));
    if ((mask = i8x16.bitmask(value)) != 0) break;
    src += 16;
  }
  store<i32>(dst, mask);
  return mask;
}
`);

async function build(profile, engine = "v8") {
  const file = `${dir}/${profile}-${engine}`;
  const env = { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: engine, AS_SIMD_GROUP_SCANS: "0" };
  if (profile === "default") delete env.AS_SIMD_FAST_SIGN_TESTS;
  else env.AS_SIMD_FAST_SIGN_TESTS = profile;
  execFileSync("node_modules/.bin/asc", [input, "--config", "none", "--enable", "simd", "-O3", "--transform", "./transform",
    "-o", `${file}.wasm`, "-t", `${file}.wat`], { env });
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(`${file}.wasm`), {
    env: { abort() { throw Error("abort"); } },
  });
  const base = api.memory.grow(1) * 65536;
  return { api, base, wat: readFileSync(`${file}.wat`, "utf8") };
}

const [control, lazyIf, defaultV8, defaultJsc, defaultWago] = await Promise.all([
  build("0"), build("lazy-if"), build("default"), build("default", "jsc"), build("default", "wago"),
]);
const body = ({ wat }, name) => new RegExp(`^ \\(func \\$\\S*/${name} [^]*?\\n \\)`, "m").exec(wat)?.[0] ?? "";
assert.doesNotMatch(body(control, "conditional"), /v128\.any_true/);
assert.match(body(lazyIf, "conditional"), /v128\.any_true[\s\S]*i8x16\.bitmask/);
assert.equal(body(lazyIf, "rawConditional"), body(control, "rawConditional"));
assert.match(body(defaultV8, "stop"), /v128\.any_true[\s\S]*i8x16\.bitmask/);
assert.match(body(defaultJsc, "stop"), /v128\.any_true[\s\S]*i8x16\.bitmask/);
assert.doesNotMatch(body(defaultWago, "stop"), /v128\.any_true/);
assert.doesNotMatch(body(defaultV8, "conditional"), /v128\.any_true/);

for (const { api, base } of [control, lazyIf, defaultV8, defaultJsc, defaultWago]) {
  const bytes = new Uint8Array(api.memory.buffer);
  const data = new DataView(bytes.buffer);
  const src = base + 1, dst = base + 81;
  for (const mask of [0, 1, 0x8000, 0x8081, 0xffff]) {
    bytes.fill(0, src, src + 48);
    for (let i = 0; i < 16; i++) if (mask & (1 << i)) bytes[src + i + 16] = 42;
    assert.equal(api.conditional(dst, src + 16), mask ? mask + 7 : -5);
    assert.equal(data.getInt32(dst, true), mask ? mask : -1);
    assert.equal(api.stop(src, 3, dst), mask);
    assert.equal(data.getInt32(dst, true), mask);
    for (let i = 0; i < 8; i++) bytes[src + 2 * i + 1] = mask & (1 << i) ? 0x80 : 0x7f;
    assert.equal(api.rawConditional(dst, src), mask & 255 ? (mask & 255) + 7 : -5);
  }
  assert.equal(api.stop(src, 0, dst), -1);
  data.setInt32(dst, 0x12345678, true);
  assert.throws(() => api.conditional(dst, bytes.length - 15), WebAssembly.RuntimeError);
  assert.equal(data.getInt32(dst, true), 0x12345678);
}
console.log("Lazy SIMD masks preserve hit and miss values, raw sign lanes, and trapping loads.");
