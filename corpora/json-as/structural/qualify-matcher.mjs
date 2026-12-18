import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const baseline = "61d305a9c2641fafee51b9614e6678f4f7c7a325";
const revision = "05a114f0f7223ee59513ea6c56a856933496fa58";
const out = resolve("build/json-structural-matcher");
const upstream = process.env.JSON_STRUCTURAL_UPSTREAM ?? out + "/upstream";
const previous = process.env.JSON_STRUCTURAL_PREVIOUS ?? out + "/prior/transform";
const fixture = out + "/src/index.ts";
const checkout = resolve(process.env.JSON_AS_DIR ?? "../json-as");
const source = "corpora/json-as/structural";
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !key.startsWith("AS_SIMD_") && !key.startsWith("JSON_")));
const compiler = resolve("node_modules/.bin/asc");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");

function extract(args, dir) {
  mkdirSync(dir, { recursive: true });
  const tar = execFileSync("git", args, { maxBuffer: 48 * 1024 * 1024 });
  execFileSync("tar", ["-xf", "-", "-C", dir], { input: tar });
}

if (!process.env.JSON_STRUCTURAL_UPSTREAM) {
  const files = execFileSync("git", ["-C", checkout, "ls-tree", "--name-only", revision + ":assembly"], {
    encoding: "utf8",
  }).trim().split("\n").filter(name => !name.startsWith("__")).map(name => "assembly/" + name);
  extract(["-C", checkout, "archive", revision, ...files, "transform", "lib", "package.json"], upstream);
  if (!existsSync(upstream + "/node_modules")) symlinkSync(checkout + "/node_modules", upstream + "/node_modules");
}
if (!process.env.JSON_STRUCTURAL_PREVIOUS) extract(["archive", baseline, "transform/lib", "transform/package.json", "assembly"], out + "/prior");

mkdirSync(out + "/src", { recursive: true });
if (!existsSync(out + "/upstream")) symlinkSync(resolve(upstream), out + "/upstream");
copyFileSync(source + "/entry.ts", fixture);
const oracle = out + "/oracle.ts";
writeFileSync(oracle, readFileSync(source + "/hand.ts", "utf8") + "\n" +
  readFileSync(source + "/subtract.ts", "utf8") +
  (await import("../../../transform/lib/json-structural-words.js")).jsonStructuralWordHelpers + `
export function wordClasses(word: u64): u64 { return __jsonWordClasses(word); }
export function packedWordClasses(word: u64): u64 { return __jsonWordPackedClasses(word); }
export function packNibbles(group: u64, shift: i32): u64 { return __jsonWordPackNibbles(group, shift); }
`);
execFileSync(compiler, [oracle, "--config", "none", "--enable", "simd", "-O3",
  "-o", out + "/oracle.wasm"], { stdio: "inherit", env });

function build(file, arch, engine, profile, transform) {
  execFileSync(compiler, [
    fixture, "--config", "none", "-O3", "--exportRuntime",
    ...(profile === "native" ? ["--enable", "simd"] : []),
    "--transform", resolve(upstream, "transform"),
    ...(transform ? ["--transform", resolve(transform)] : []),
    "-o", file,
  ], {
    stdio: "inherit",
    env: { ...env, JSON_MODE: "SIMD", JSON_STRICT: "true", JSON_CACHE: "0",
      AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine },
  });
}

const dispatcher = resolve(upstream, "assembly/index.ts");
const original = readFileSync(dispatcher, "utf8");
const gate = "if (ASC_FEATURE_SIMD) return scanValueEnd_SIMD<T>(ptr, srcEnd);";
assert.equal(original.split(gate).length, 2);
const plain = out + "/plain.wasm";
build(plain, "arm64", "v8", "native");
const modules = [];
try {
  for (const profile of ["native", "words"]) {
    // The regular public dispatcher chooses a different source scanner when
    // SIMD is off. Select the same entry explicitly to test this fallback.
    if (profile === "words") writeFileSync(dispatcher, original.replace(gate, "if (true) return scanValueEnd_SIMD<T>(ptr, srcEnd);"));
    for (const arch of ["arm64", "x64"]) {
      for (const engine of ["v8", "jsc", "wago"]) {
        const stem = `${out}/${arch}-${engine}-${profile}`;
        build(stem + "-previous.wasm", arch, engine, profile, previous);
        build(stem + ".wasm", arch, engine, profile, "./transform");
        const prior = readFileSync(stem + "-previous.wasm");
        const actual = readFileSync(stem + ".wasm");
        assert.equal(hash(actual), hash(prior), `${arch} ${engine} ${profile}`);
        modules.push({ arch, engine, profile, module: hash(actual), file: stem + ".wasm" });
      }
    }
  }
} finally {
  writeFileSync(dispatcher, original);
}

for (const runner of [process.execPath, ...(process.env.JSON_STRUCTURAL_BUN ? [process.env.JSON_STRUCTURAL_BUN] : [])]) {
  execFileSync(runner, [source + "/check.mjs", out + "/oracle.wasm", plain, ...modules.map(row => row.file)],
    { stdio: "inherit" });
}
writeFileSync(out + "/verified.json", JSON.stringify({
  baseline, revision, compiler: execFileSync(compiler, ["--version"], { encoding: "utf8" }).trim(),
  profiles: modules.map(({ file, ...row }) => row),
}, null, 2) + "\n");
console.log(`All ${modules.length} native and SIMD-free profiles matched the previous transform by hash.`);
