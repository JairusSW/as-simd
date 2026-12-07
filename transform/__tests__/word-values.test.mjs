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
}).join(""));

async function compile(profile) {
  const file = dir + "/" + profile + ".wasm";
  const native = profile === "native";
  execFileSync("node_modules/.bin/asc", [path, "--config", "none", "-O3",
    ...(native ? ["--enable", "simd"] : ["--disable", "simd", "--transform", "./transform"]),
    "-o", file], {
    env: { ...process.env, AS_SIMD_WORD_VALUES: profile === "fused" ? "1" : "0" },
  });
  const bytes = readFileSync(file);
  const { instance } = await WebAssembly.instantiate(bytes, { env: { abort() { throw Error("abort"); } } });
  return { bytes, api: instance.exports };
}
const native = await compile("native");
const scalar = await compile("scalar");
const fused = await compile("fused");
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
}
