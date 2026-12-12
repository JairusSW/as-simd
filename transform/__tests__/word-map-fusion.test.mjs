import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = "build/word-map-fusion-tests";
mkdirSync(dir, { recursive: true });
const path = `${dir}/input.ts`;
const source = `
import { v128_swar } from "../../assembly/v128/fallback";

@inline function normalize(x: v128): v128 {
  const half = f32x4.mul(v128.or(v128.and(x, i32x4.splat(0x7fffff)), i32x4.splat(0x3f800000)), f32x4.splat(0.5));
  return f32x4.sub(half, f32x4.splat(0.75));
}

export function scratch(): u64 { return v128_swar.take_hi(); }

export function pair(left: usize, right: usize, input: usize, blocks: u32): void {
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(left + offset, normalize(v128.load(input + offset)));
  }
  for (let i: u32 = 0; i < blocks; i++) {
    const offset = usize(i) << 4;
    v128.store(right + offset, v128.xor(v128.load(input + offset), i64x2.splat(0x5555)));
  }
}
`;
writeFileSync(path, source);

async function build(mode) {
  const wasm = `${dir}/${mode}.wasm`, wat = `${dir}/${mode}.wat`;
  const env = { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8" };
  if (mode === "default") delete env.AS_SIMD_WORD_MAP_FUSION;
  else env.AS_SIMD_WORD_MAP_FUSION = mode === "control" ? "0" : "1";
  execFileSync("node_modules/.bin/asc", [path, "--config", "none", "-O3", "--disable", "simd",
    "--transform", "./transform", "-o", wasm, "-t", wat,
    ...(mode === "shared" ? ["--enable", "threads", "--sharedMemory", "--maximumMemory", "4"] : []),
  ], { env });
  const bytes = readFileSync(wasm);
  const { instance } = await WebAssembly.instantiate(bytes, { env: { abort() { throw Error("abort"); } } });
  const { memory } = instance.exports;
  const base = memory.grow(1) * 65536;
  const body = /^ \(func \$\S*\/pair [^]*?\n \)/m.exec(readFileSync(wat, "utf8"))?.[0] ?? "";
  return { api: instance.exports, base, bytes, loops: (body.match(/\bloop \$/g) ?? []).length };
}

const [control, automatic, forced, shared] = await Promise.all(["control", "default", "forced", "shared"].map(build));
assert.equal(control.loops, 2);
assert.equal(automatic.loops, 3);
assert.deepEqual(automatic.bytes, forced.bytes);
assert.equal(shared.loops, 2);

const capacity = 65536;
function run({ api, base }, offsets, blocks) {
  const data = new Uint8Array(api.memory.buffer, base, capacity);
  for (let i = 0; i < data.length; i++) data[i] = (54 + i * 19 + (i >> 7)) & 255;
  let trap = false;
  try {
    api.pair(...offsets.map(offset => base + offset), blocks);
  } catch (error) {
    assert.ok(error instanceof WebAssembly.RuntimeError);
    trap = true;
  }
  return { data: data.slice(), scratch: api.scratch(), trap };
}

for (const blocks of [0, 1, 3, 13, 65, 1023, 0xffffffff]) {
  const end = capacity - Math.min(blocks, 4096) * 16;
  for (const offsets of [[32771, 49011, 3], [3, 49011, 3], [32771, 32772, 3],
    [32771, 49011, end], [32771, 49011, end + 1], [end + 1, 49011, 3], [32771, end + 1, 3]]) {
    assert.deepEqual(run(automatic, offsets, blocks), run(control, offsets, blocks), `${blocks} ${offsets}`);
  }
}
console.log("Guarded word loops share loads and preserve overlap, scratch, and partial writes before traps.");
