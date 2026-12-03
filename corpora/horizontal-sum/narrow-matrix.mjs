import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = "build/corpora/horizontal-sum/narrow-matrix";
mkdirSync(dir, { recursive: true });
const cases = [];
const functions = [];
for (const width of [8, 16])
  for (const signed of [false, true]) {
    const lanes = 128 / width;
    for (const [name, op] of [
      ["intersection", "&"],
      ["union", "|"],
      ["parity", "^"],
    ]) {
      // Use a different lane order from the performance corpus.
      const terms = Array.from(
        { length: lanes },
        (_, i) =>
          `i32(i${width}x${lanes}.extract_lane_${signed ? "s" : "u"}(v, ${(5 * i + 3) % lanes}))`,
      );
      for (const range of [false, true]) {
        const symbol = [
          name,
          width,
          signed ? "signed" : "unsigned",
          range ? "range" : "count",
        ].join("_");
        cases.push({ symbol, width, signed, name, range });
        functions.push(`export function ${symbol}(p: usize, length: i32, seed: i32): i32 {
        ${range ? "for (let pos = 0; pos + 16 <= length; pos += 16)" : "while (length--)"} {
          const v = v128.load(${range ? "p + usize(pos)" : "p"});
          seed ${op}= ${terms.join(" " + op + " ")};
          ${range ? "" : "p += 16;"}
        }
        return seed;
      }`);
      }
    }
  }
writeFileSync(dir + "/source.ts", functions.join("\n"));
const modules = [];
for (const mode of ["plain", "portable", "x64", "fallback"]) {
  const options =
    mode === "fallback"
      ? ["--disable", "simd", "--exportRuntime"]
      : ["--enable", "simd"];
  if (mode !== "plain") options.push("--transform", "./transform");
  const out = dir + "/" + mode + ".wasm";
  if (mode === "portable") options.push("-t", dir + "/portable.wat");
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("AS_SIMD_")),
  );
  if (mode === "x64") env.AS_SIMD_TARGET = mode;
  execFileSync(
    "node_modules/.bin/asc",
    [dir + "/source.ts", "--config", "none", "-O3", ...options, "-o", out],
    { env },
  );
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(out), {
    env: {
      abort() {
        throw Error("abort");
      },
    },
  });
  const base = api.__new
    ? api.__pin(api.__new(8192, 1))
    : api.memory.grow(1) * 65536;
  modules.push({ mode, api, base });
}
const code = readFileSync(dir + "/portable.wat", "utf8");
assert.equal((code.match(/i32x4\.extract_lane 0/g) ?? []).length, cases.length);
assert.doesNotMatch(code, /i(?:8x16|16x8)\.extract_lane/);
let state = 0x12345678;
function random() {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return state;
}
for (let trial = 0; trial < 50; trial++) {
  const n = trial % 13 === 0 ? 0 : (random() >>> 0) % 120;
  const offset = trial % 16,
    seed = random();
  const bytes = new Uint8Array(16 * n + 16);
  for (let i = 0; i < bytes.length; i++)
    bytes[i] =
      trial % 4 === 0
        ? 255
        : trial % 4 === 1
          ? i === offset + 5
            ? 0x80
            : 0
          : random();
  const view = new DataView(bytes.buffer);
  for (const { api, base } of modules)
    new Uint8Array(api.memory.buffer).set(bytes, base);
  for (const { symbol, width, signed, name, range } of cases) {
    let expected = seed;
    const read = (signed ? "getInt" : "getUint") + width;
    for (let i = offset; i < offset + n * 16; i += width / 8) {
      const value = view[read](i, true);
      if (name === "intersection") expected &= value;
      else if (name === "union") expected |= value;
      else expected ^= value;
    }
    for (const { mode, api, base } of modules) {
      const count = range ? n * 16 + (trial % 16) : n;
      assert.equal(
        api[symbol](base + offset, count, seed),
        expected,
        [symbol, mode, trial].join(" "),
      );
    }
  }
}
console.log(
  "All 24 narrow reduction shapes matched seeded scalar oracles across 50 inputs and four compiler profiles.",
);
