import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const [arch] = process.argv.slice(2);
assert.ok(arch === "arm64" || arch === "x64");
const corpus = "corpora/json-as/digit-runs";
const sweep = process.env.AS_SIMD_JSON_DIGIT_RUN_SWEEP === "1";
const pages = process.env.AS_SIMD_JSON_DIGIT_RUN_SWEEP === "pages";
const probes = process.env.AS_SIMD_JSON_DIGIT_RUN_SWEEP === "probes";
const out = resolve(probes ? "build/json-digit-page-probes" : pages ? "build/json-digit-pages" :
  sweep ? "build/json-digit-streams" : "build/json-digits");
const profiles = probes ? ["plain", "hybrid", "page-once", "page-pair-once"] :
  pages ? ["plain", "hybrid", "page", "page-pair"] : sweep
  ? ["plain", "control", "hybrid", "stream", "narrow-run", "hand"]
  : ["plain", "control", "hybrid", "hybrid-mask", "hand"];
const upstream = out + "/upstream";
const checkout = resolve(process.env.JSON_AS_DIR ?? "../json-as");
const revision = "05a114f0f7223ee59513ea6c56a856933496fa58";
mkdirSync(upstream, { recursive: true });
mkdirSync(out + "/src", { recursive: true });
if (!existsSync(upstream + "/node_modules")) symlinkSync(checkout + "/node_modules", upstream + "/node_modules");
const sources = execFileSync("git", ["-C", checkout, "ls-tree", "--name-only", revision + ":assembly"], {
  encoding: "utf8",
}).trim().split("\n").filter(name => !name.startsWith("__")).map(name => "assembly/" + name);
const fixtures = ["canada.min", "canada.pretty", "poet.min", "twitter.min"]
  .map(name => `assembly/__benches__/payloads/${name}.json`);
const packed = execFileSync("git", ["-C", checkout, "archive", revision, ...sources, ...fixtures,
  "lib", "transform", "package.json"], { maxBuffer: 32 * 1024 * 1024 });
execFileSync("tar", ["-xf", "-", "-C", upstream], { input: packed });
copyFileSync(corpus + "/entry.ts", out + "/src/index.ts");
const scanner = upstream + "/assembly/util/scanDigits.ts";
const original = readFileSync(scanner, "utf8");
const probe = "  let remaining = end - ptr;\n";
assert.equal(original.split(probe).length, 2);
const hand = original.replace(probe, probe + readFileSync(corpus + "/hand.ts", "utf8"));
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));
for (const engine of ["v8", "jsc", "wago"]) {
  const dir = `${out}/${arch}/${engine}`;
  mkdirSync(dir, { recursive: true });
  try {
    for (const profile of profiles) {
      const path = `${dir}/${profile}.wasm`;
      writeFileSync(scanner, profile === "hand" ? hand : original);
      execFileSync("node_modules/.bin/asc", [
        out + "/src/index.ts", "--config", "none", "--enable", "simd", "--enable", "bulk-memory",
        "--noAssert", "--uncheckedBehavior", "always", "--exportRuntime", "-O3",
        "--transform", upstream + "/transform", ...(profile === "plain" ? [] : ["--transform", "./transform"]),
        "-o", path,
      ], { stdio: "inherit", env: {
        ...env, JSON_MODE: "SIMD", JSON_STRICT: "true", JSON_CACHE: "0",
        AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine, AS_SIMD_JSON_DIGITS: profile,
      } });
      execFileSync("wasm-opt", [
        path, "-o", path + ".opt", "-O4", "-tnh", "-iit", "-ifwl", "-s", "0", "--enable-simd",
        "--enable-bulk-memory", "--enable-nontrapping-float-to-int", "--enable-tail-call",
        "--enable-sign-ext", "--enable-mutable-globals",
      ]);
      renameSync(path + ".opt", path);
    }
    const hashes = profiles.slice(1).map(profile =>
      createHash("sha256").update(readFileSync(`${dir}/${profile}.wasm`)).digest("hex"));
    assert.equal(new Set(hashes).size, profiles.length - 1);
  } finally {
    writeFileSync(scanner, original);
  }
}
