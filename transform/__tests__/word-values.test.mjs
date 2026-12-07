import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = "build/word-values-tests";
mkdirSync(dir, { recursive: true });
const path = dir + "/input.ts";
const widths = [8, 16, 32, 64];
writeFileSync(path, `
const buffer = memory.data(64);
export function space(): usize { return buffer; }
` + widths.map(width => {
  const ns = "i" + width + "x" + 128 / width;
  return `
export function mix${width}(n: i32, m: i32): void {
  const v = v128.load(buffer);
  const sum = ${ns}.add(v, v128.load(buffer + 16));
  const combined = v128.or(${ns}.shr_u(sum, n), ${ns}.shl(sum, m));
  v128.store(buffer + 32, v128.xor(combined, v));
}
`;
}).join("") + `
@inline
function swap(v: v128): v128 {
  return i32x4.shuffle(v, v, 1, 0, 3, 2);
}

@inline
function rotate(v: v128): v128 {
  return v128.or(i32x4.shr_u(v, 7), i32x4.shl(v, 25));
}

export function rotateAssignments(p: usize, q: usize, dst: usize): void {
  const initial = v128.load(p);
  let value = initial;
  value = i32x4.add(value, v128.load(q));
  value = rotate(value);
  v128.store(dst, value);
}

export function mixAssignments(p: usize, q: usize, dst: usize): void {
  let value = v128.load(p);
  value = v128.xor(value, v128.load(q));
  value = swap(value);
  v128.store(dst, value);
}
`);

async function compile(profile) {
  const file = dir + "/" + profile + ".wasm";
  const native = profile === "native";
  execFileSync("node_modules/.bin/asc", [path, "--config", "none", "-O3",
    ...(native ? ["--enable", "simd"] : ["--disable", "simd", "--transform", "./transform"]),
    "-o", file], {
    env: { ...process.env,
      AS_SIMD_WORD_VALUES: profile === "fused" || profile === "assignments" ? "1" : "0",
      AS_SIMD_WORD_ASSIGNMENTS: profile === "assignments" ? "1" : "0",
    },
  });
  const bytes = readFileSync(file);
  const { instance } = await WebAssembly.instantiate(bytes, { env: { abort() { throw Error("abort"); } } });
  return { bytes, api: instance.exports };
}
const native = await compile("native");
const scalar = await compile("scalar");
const fused = await compile("fused");
const assignments = await compile("assignments");
assert.notDeepEqual(assignments.bytes, fused.bytes);
assert.notDeepEqual(fused.bytes, scalar.bytes);
const input = Uint8Array.from({ length: 32 }, (_, i) => (i * 239 + 133) & 255);
const run = (api, width, n) => {
  const memory = new Uint8Array(api.memory.buffer);
  const start = api.space();
  memory.set(input, start);
  api["mix" + width](n, width - n);
  return memory.slice(start + 32, start + 48);
};
for (const width of widths) for (const n of [-1, 0, 1, width / 2, width - 1, width, 255]) {
  const expected = run(native.api, width, n);
  assert.deepEqual(run(scalar.api, width, n), expected);
  assert.deepEqual(run(fused.api, width, n), expected);
  assert.deepEqual(run(assignments.api, width, n), expected);
}


for (const api of [native.api, assignments.api]) {
  const start = api.space();
  const view = new Uint8Array(api.memory.buffer);
  view.set(input, start);
  api.mixAssignments(start, start + 16, start + 32);
  const bytes = view.slice(start + 32, start + 48);
  assert.deepEqual(bytes, Uint8Array.from({ length: 16 }, (_, i) => input[i ^ 4] ^ input[16 + (i ^ 4)]));
  assert.throws(() => api.mixAssignments(start, view.length - 8, start + 32), WebAssembly.RuntimeError);
  assert.deepEqual(view.slice(start + 32, start + 48), bytes);
}

const results = [native.api, assignments.api].map(api => {
  const start = api.space();
  const view = new Uint8Array(api.memory.buffer);
  view.set(input, start);
  api.rotateAssignments(start, start + 16, start + 1);
  return view.slice(start + 1, start + 17);
});
assert.deepEqual(results[1], results[0]);
