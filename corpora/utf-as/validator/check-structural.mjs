import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isUtf8 } from "node:buffer";

const dir = process.argv[2] ?? "build/utf-validator-structure";
const revision = "ed2a0b277ac90850c644b6d5f99c4f6c139a0345";
const utf = process.env.UTF_AS_DIR ?? "../utf-as";
const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));
const extract = file => execFileSync("git", ["-C", utf, "show", `${revision}:assembly/utf/${file}.ts`], { encoding: "utf8" });
const rename = (source, names) => source.replace(/[A-Za-z_$][\w$]*/g,
  name => Object.hasOwn(names, name) ? names[name] : name);

mkdirSync(`${dir}/original/utf`, { recursive: true });
mkdirSync(`${dir}/changed/kernel`, { recursive: true });
mkdirSync(`${dir}/invalid/kernel`, { recursive: true });
const validator = extract("validate");
const common = extract("common");
writeFileSync(`${dir}/original/utf/validate.ts`, validator);
writeFileSync(`${dir}/original/utf/common.ts`, common);
const entry = (file, driver, scratch, second = "") => `
  import { ${driver} as run, ${scratch} as temporary${second ? `, ${second} as other` : ""} } from "${file}";
  export function validateUtf8(src: usize, size: i32): bool { return run(src, size); }
  export function scratchPointer(): usize { return temporary; }
  ${second ? "export function alternateUtf8(src: usize, size: i32): bool { return other(src, size); }" : ""}
`;
writeFileSync(`${dir}/original/entry.ts`, entry("./utf/validate", "validateSimd", "SCRATCH"));

const libs = {
  u8x16: ["lanesU8", "makeVector"], MASK_0x0F: ["nibbleMask", "smallBits"], MASK_0x80: ["signMask", "highBits"],
  shr4_u8: ["nibbleHigh", "highHalf"], prev1: ["shift1", "lastByte"], prev2: ["shift2", "lastPair"],
  prev3: ["shift3", "lastTriple"], block_is_ascii: ["asciiVectors", "allClean"],
};
const mappings = Object.fromEntries(Object.entries(libs).map(([name, [, alias]]) => [name, alias]));
const commonRenamed = rename(common,
  Object.fromEntries(Object.entries(libs).map(([name, [exportName]]) => [name, exportName])))
  .replace("return i8x16.bitmask(any) == 0;", "return !v128.any_true(v128.and(any, v128.splat<u8>(128)));");

// Use the unconditional chunk chain and rename the entire UTF-8 driver.
// Keep the UTF-16 declarations outside the match.
const start = validator.indexOf("  const m0 = i8x16.bitmask(b0);");
const end = validator.indexOf("\n}\n\nfunction tail_is_ascii", start);
assert.ok(start > 0 && end > start);
let changed = validator.slice(0, start) + `  error = check_chunk(b0, prevInput, error);
  error = check_chunk(b1, b0, error);
  error = check_chunk(b2, b1, error);
  error = check_chunk(b3, b2, error);
  return error;` + validator.slice(end);
changed = rename(changed, {
  ...mappings,
  validateSimd: "blockVerdict", check_chunk: "testWindow", check_block_subdivided: "checkAllWindows",
  check_special_cases: "checkLeadingPairs", check_multibyte_lengths: "requiredContinuations",
  is_incomplete: "pendingTail", tail_is_ascii: "remainingClean", BYTE_1_HIGH: "highLeading",
  BYTE_1_LOW: "lowLeading", BYTE_2_HIGH: "highFollowing", SCRATCH: "padding",
  buf: "data", len: "size", pos: "offset", prevInput: "previousVector", prevIncomplete: "pendingBytes",
  basePtr: "address", error: "seenErrors", b0: "chunkA", b1: "chunkB", b2: "chunkC", b3: "chunkD",
}).replace(/import\s*\{[\s\S]*?\}\s*from "\.\/common";/,
  `import { ${Object.values(libs).map(([name, alias]) => `${name} as ${alias}`).join(", ")} } from "./vectors";`);
const secondStart = changed.indexOf("@unsafe export function blockVerdict(");
const secondEnd = changed.indexOf("// --- UTF-16", secondStart);
assert.ok(secondStart > 0 && secondEnd > secondStart);
changed += "\n" + changed.slice(secondStart, secondEnd).replace("blockVerdict", "alternateVerdict");
const altered = changed.replace("const TOO_SHORT: u8     = 1 << 0;", "const TOO_SHORT: u8 = 0;");
assert.notEqual(altered, changed);
for (const [variant, code] of [["changed", changed], ["invalid", altered]]) {
  writeFileSync(`${dir}/${variant}/kernel/vectors.ts`, commonRenamed);
  writeFileSync(`${dir}/${variant}/kernel/lookup.ts`, code);
  writeFileSync(`${dir}/${variant}/entry.ts`,
    entry("./kernel/lookup", "blockVerdict", "padding", "alternateVerdict"));
}

function build(name, feature, setting, expected) {
  const arch = setting === "latin-entry" ? "x64" : "arm64";
  const output = `${dir}/${name}-${setting}-${feature}.wasm`;
  const result = spawnSync("node_modules/.bin/asc", [
    `${dir}/${name}/entry.ts`, "--config", "none", `--${feature}`, "simd",
    "-O3", "--exportRuntime", "--transform", "./transform", "-o", output,
  ], {
    env: { ...clean, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: "v8", AS_SIMD_OPTIMIZE_DEBUG: "1",
      AS_SIMD_UTF8_FIXED_VALIDATE: feature === "enable" ? setting : "0",
      AS_SIMD_UTF8_SWAR_VALIDATION: feature === "disable" ? setting : "0" },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  const matched = /added fixed-width UTF-8 validation groups|lowered 2 UTF-8 validators to packed words/;
  if (expected) assert.match(result.stderr, matched);
  else assert.doesNotMatch(result.stderr, matched);
  return output;
}

const plain = build("changed", "enable", "0", false);
const plainPortable = build("changed", "disable", "0", false);
const native = [
  build("changed", "enable", "entry-call", true),
  build("changed", "enable", "latin-entry", true),
  build("changed", "enable", "1", true),
  build("changed", "enable", "latin", true),
  build("changed", "enable", "entry", true),
];
const portable = [
  build("changed", "disable", "adaptive", true),
  build("changed", "disable", "two-byte-entry", true),
];
const rejected = build("invalid", "disable", "adaptive", false);
const unoptimized = build("invalid", "disable", "0", false);
assert.deepEqual(readFileSync(rejected), readFileSync(unoptimized));

for (const file of [...native, ...portable]) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const input = Buffer.from("世界hello".repeat(128));
  const ptr = api.memory.grow(1) * 65536 + 3;
  const bytes = new Uint8Array(api.memory.buffer);
  for (const at of [-1, 0, 62, 63, 64, 191, 192, 385, input.length - 1]) {
    const value = Buffer.from(input);
    if (at >= 0) value[at] = 255;
    bytes.set(value, ptr);
    const expected = isUtf8(value);
    assert.equal(Boolean(api.validateUtf8(ptr, value.length)), expected);
    assert.equal(Boolean(api.alternateUtf8(ptr, value.length)), expected);
  }
}

// Reuse the full byte-pair, code point, trap, and exported-scratch checks.
execFileSync("node", ["corpora/utf-as/packed-words/check.mjs", plain, ...native], { stdio: "inherit" });
execFileSync("node", ["corpora/utf-as/packed-words/check.mjs", plainPortable, ...portable], { stdio: "inherit" });
console.log("Renamed validators selected both schedules, and altered lookup tables retained the original validator.");

const baseline = process.env.AS_SIMD_UTF_VALIDATOR_PRIOR;
if (baseline) {
  for (const arch of ["arm64", "x64"]) {
    for (const engine of ["v8", "jsc", "wago"]) {
      for (const feature of ["enable", "disable"]) {
        const [prior, current] = [baseline, "./transform"].map((transform, i) => {
          const output = `${dir}/${arch}-${engine}-${feature}-${i}.wasm`;
          execFileSync("node_modules/.bin/asc", [
            `${dir}/original/entry.ts`, "--config", "none", `--${feature}`, "simd",
            "-O3", "--exportRuntime", "--transform", transform, "-o", output,
          ], { env: { ...clean, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine } });
          return readFileSync(output);
        });
        assert.deepEqual(current, prior, `${arch}/${engine}/${feature} default changed`);
      }
    }
  }
  console.log("Native and portable defaults match the previous modules for both architectures and all three engines.");
}
