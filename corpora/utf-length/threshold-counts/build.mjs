import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [arch, directory] = process.argv.slice(2);
assert.ok(["arm64", "x64"].includes(arch) && directory);
const out = resolve(directory);
mkdirSync(out, { recursive: true });
const revision = "ed2a0b277ac90850c644b6d5f99c4f6c139a0345";
const upstream = execFileSync("git", ["-C", process.env.UTF_AS_DIR ?? "../utf-as", "show",
  `${revision}:assembly/utf/length.ts`], { encoding: "utf8" });
const original = `  const ge80 = i16x8.ge_u(v, SPLAT_80_U16);
  const ge800 = i16x8.ge_u(v, SPLAT_800_U16);
  let bytes = 8
    + popcnt<i32>(i16x8.bitmask(ge80))
    + popcnt<i32>(i16x8.bitmask(ge800));`;
const handwritten = `  const bytes2 = i16x8.min_u(v, i16x8.splat(255));
  const bytes3 = i16x8.shr_u(v, 4);
  const indicators = i8x16.narrow_i16x8_u(bytes2, bytes3);
  let bytes = 8 + popcnt<i32>(i8x16.bitmask(indicators));`;
assert.equal(upstream.split(original).length, 2);
writeFileSync(join(out, "upstream.ts"), upstream);
writeFileSync(join(out, "hand.ts"), upstream.replace(original, handwritten));

const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
for (const engine of ["v8", "jsc", "wago"]) {
  const base = join(out, engine);
  mkdirSync(base, { recursive: true });
  const profiles = ["plain", "control", "hand", "hand-transformed", "narrow", "mixed", "default"];
  for (const profile of profiles) {
    const direct = profile === "plain" || profile === "hand";
    const input = join(out, profile.startsWith("hand") ? "hand.ts" : "upstream.ts");
    const output = join(base, profile + ".wasm");
    const env = { ...clean, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine };
    if (profile !== "default") env.AS_SIMD_UTF16_LENGTH = "0";
    if (profile === "narrow" || profile === "mixed") env.AS_SIMD_NARROW_THRESHOLD_COUNTS = profile;
    execFileSync("node_modules/.bin/asc", [input, "--config", "none", "--enable", "simd", "-O3", "--exportRuntime",
      ...(direct ? [] : ["--transform", "./transform"]), "-o", output], { env, stdio: "inherit" });
  }
  assert.deepEqual(readFileSync(join(base, "narrow.wasm")), readFileSync(join(base, "hand-transformed.wasm")),
    `${arch}/${engine}: automatic narrowing should match the same-transform handwritten Wasm`);
  for (const profile of ["narrow", "mixed"]) {
    const module = join(base, profile + ".wasm");
    assert.ok(!readFileSync(join(base, "control.wasm")).equals(readFileSync(module)),
      `${arch}/${engine}: ${profile} did not change the output`);
    const instructions = execFileSync("wasm-tools", ["print", module], { encoding: "utf8" });
    assert.match(instructions, /i8x16\.narrow_i16x8_u/);
    if (profile === "mixed") assert.match(instructions, /i64\.popcnt/);
  }
  execFileSync(process.execPath, ["corpora/utf-length/groups/check.mjs",
    ...profiles.map(profile => join(base, profile + ".wasm"))], { stdio: "inherit" });
}
