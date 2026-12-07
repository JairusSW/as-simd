import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = "build/word-memory-offsets";
mkdirSync(dir, { recursive: true });
const source = dir + "/input.ts";
writeFileSync(
  source,
  `
export function convert(src: usize, dst: usize): void {
  const first = v128.load(src, 12);
  v128.store(dst, v128.xor(first, v128.load(src, 28)), 4);
}
export function far(src: usize, dst: usize): void {
  v128.store(dst, v128.load(src, 0xfffffffc));
}
`,
);

async function compile(name, featureArgs, offsets, entry = source) {
  const file = dir + "/" + name + ".wasm";
  const wat = dir + "/" + name + ".wat";
  execFileSync(
    "node_modules/.bin/asc",
    [
      entry,
      "--config",
      "none",
      "--runtime",
      "stub",
      "-O3",
      ...featureArgs,
      "-o",
      file,
      "-t",
      wat,
    ],
    {
      env: {
        ...process.env,
        AS_SIMD_WORD_ARITHMETIC: "1",
        AS_SIMD_WORD_IMMEDIATE_OFFSETS: offsets ? "1" : "0",
      },
    },
  );
  const { instance } = await WebAssembly.instantiate(readFileSync(file), {
    env: {
      abort() {
        throw Error("abort");
      },
    },
  });
  return { api: instance.exports, wat: readFileSync(wat, "utf8") };
}

const native = await compile("native", ["--enable", "simd"], false);
const fallback = ["--disable", "simd", "--transform", "./transform"];
const control = await compile("control", fallback, false);
const immediate = await compile("immediate", fallback, true);
const shared = await compile(
  "shared",
  [
    ...fallback,
    "--enable",
    "threads",
    "--sharedMemory",
    "--maximumMemory",
    "4",
  ],
  true,
);
assert.match(immediate.wat, /i64\.load offset=20\b/);
assert.match(immediate.wat, /i64\.store offset=12\b/);
assert.doesNotMatch(shared.wat, /i64\.store offset=12\b/);

function run({ api }) {
  const base = api.memory.grow(1) * 65536;
  const view = new Uint8Array(api.memory.buffer);
  for (let i = 0; i < 64; i++) view[base + i] = (i * 119) & 255;
  api.convert(base, base + 19); // The output overlaps both input vectors.
  const actual = view.slice(base, base + 64);
  view.fill(0x91, view.length - 16);
  for (const [src, dst] of [
    [view.length - 23, base + 16], // high load fails
    [base, view.length - 12], // high store fails
    [0xfffffff8, base + 16], // effective source address must not wrap
    [base, 0xfffffffc], // effective destination address must not wrap
  ]) {
    assert.throws(() => api.convert(src, dst), WebAssembly.RuntimeError);
    assert.deepEqual(view.slice(base, base + 64), actual);
    assert.ok(view.slice(-16).every((byte) => byte === 0x91));
  }
  assert.throws(() => api.far(base, base + 16), WebAssembly.RuntimeError);
  assert.deepEqual(view.slice(base, base + 64), actual);
  return actual;
}
const expected = run(native);
for (const variant of [control, immediate, shared])
  assert.deepEqual(run(variant), expected);
console.log(
  "Immediate offsets preserved overlap, non-wrapping addresses, shared memory and whole-vector traps.",
);

writeFileSync(
  dir + "/user-load.ts",
  `
export function marker<T>(ptr: usize, offset: usize = 0): T {
  return <T>(ptr + offset + 42);
}
`,
);
const shadowed = dir + "/shadowed.ts";
writeFileSync(
  shadowed,
  `
import { marker as load } from "./user-load";
${readFileSync(source, "utf8")}
export function marker(): u64 { return load<u64>(0); }
`,
);
const shadowedControl = await compile(
  "shadowed-control",
  fallback,
  false,
  shadowed,
);
const shadowedImmediate = await compile(
  "shadowed-immediate",
  fallback,
  true,
  shadowed,
);
assert.equal(shadowedImmediate.wat, shadowedControl.wat);
assert.equal(shadowedImmediate.api.marker(), 42n);
assert.deepEqual(run(shadowedImmediate), expected);
