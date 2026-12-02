import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

// Reuse each application's constants and operation order for all schedules.
const source = readFileSync("corpora/applications/text.ts", "utf8");
const entries = [
  ...source.matchAll(
    /export function (\w+)\(p: usize, blocks: u32\): u32 \{[\s\S]*?count \+= popcnt\(([^\n]*)\);/g,
  ),
];
assert.equal(entries.length, 10);
const out = "build/corpora";
mkdirSync(out, { recursive: true });
const binary = (op, a, b) => `v128.${op}(${a}, ${b})`;
function vectorPredicate(predicate) {
  const invert = predicate.startsWith("~");
  const terms = predicate
    .replace(/^~/, "")
    .replace(/ & 0xffff$/, "")
    .split(" | ")
    .map((term) => {
      const [, name, lower, upper] =
        /^(eq|range)\(x, (-?\d+)(?:, (-?\d+))?\)$/.exec(term);
      const compare = (op, n) => `i8x16.${op}(x, i8x16.splat(${n}))`;
      return name === "eq"
        ? compare("eq", lower)
        : binary("and", compare("ge_u", lower), compare("le_u", upper));
    });
  const result = terms.reduce((left, right) => binary("or", left, right));
  return invert ? `v128.not(${result})` : result;
}
const scalarSum = `
@inline function sumWord(x: u64): u32 {
  const even: u64 = 0x00ff00ff00ff00ff;
  const pairs = (x & even) + ((x >> 8) & even);
  return <u32>((pairs * 0x0001000100010001) >> 48);
}
@inline function sum(x: v128): u32 {
  return sumWord(i64x2.extract_lane(x,0)) + sumWord(i64x2.extract_lane(x,1));
}`;
const vectorSum = `
@inline function sum(x:v128):u32 {
  const words = i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(x));
  return i32x4.extract_lane(words,0) + i32x4.extract_lane(words,1) + i32x4.extract_lane(words,2) + i32x4.extract_lane(words,3);
}`;
for (const mode of ["scalar", "vector", "masks"]) {
  let code = mode === "scalar" ? scalarSum : vectorSum;
  for (const [, name, predicate] of entries) {
    const mask = name + "Mask";
    code += `
@inline function ${mask}(p:usize):v128 {
  const x=v128.load(p);
  return ${vectorPredicate(predicate)};
}
export function ${name}(p:usize,blocks:u32):u32 {
  let count:u32=0;
  while(blocks>=64) {
    let a=i8x16.splat(0), b=a, c=a, d=a;
    const end=p+1024;
    do {
      ${["a", "b", "c", "d"].map((v, i) => (mode === "masks" ? `count += popcnt(i8x16.bitmask(${mask}(p+${16 * i})));` : `${v}=i8x16.sub(${v},${mask}(p+${16 * i}));`)).join("\n      ")}
      p+=64;
    } while(p!=end);
    ${mode === "masks" ? "" : "count+=sum(i8x16.add(i8x16.add(a,b),i8x16.add(c,d)));"}
    blocks-=64;
  }
  while(blocks--) {
    count+=popcnt(i8x16.bitmask(${mask}(p)));
    p+=16;
  }
  return count;
}\n`;
  }
  const file = out + "/byte-count-" + mode;
  writeFileSync(file + ".ts", code);
  execFileSync(
    "node_modules/.bin/asc",
    [
      file + ".ts",
      "--config",
      "none",
      "--enable",
      "simd",
      "-O3",
      "--transform",
      "./transform",
      "-o",
      file + ".wasm",
    ],
    { env: { ...process.env, AS_SIMD_TARGET: "x64" } },
  );
}
