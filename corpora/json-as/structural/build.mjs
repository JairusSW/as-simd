import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const [arch, stage] = process.argv.slice(2);
assert.ok(["arm64", "x64"].includes(arch));
const out = resolve("build/json-structural");
const root = resolve(process.env.JSON_AS_DIR ?? "../json-as");
const upstream = out + "/upstream";
const revision = "05a114f0f7223ee59513ea6c56a856933496fa58";
const fixture = out + "/src";
const source = "corpora/json-as/structural";
mkdirSync(upstream, { recursive: true });
mkdirSync(fixture, { recursive: true });
const files = execFileSync("git", ["-C", root, "ls-tree", "--name-only", revision + ":assembly"],
  { encoding: "utf8" }).trim().split("\n")
  .filter(name => !name.startsWith("__")).map(name => "assembly/" + name);
const payloads = ["canada", "citm_catalog", "twitter"]
  .map(name => "assembly/__benches__/payloads/" + name + ".min.json");
const archive = execFileSync("git", [
  "-C", root, "archive", revision, ...files, ...payloads, "package.json", "lib", "transform",
], { maxBuffer: 32 * 1024 * 1024 });
execFileSync("tar", ["-x", "-C", upstream], { input: archive });
if (!existsSync(upstream + "/node_modules")) symlinkSync(root + "/node_modules", upstream + "/node_modules");
copyFileSync(source + "/entry.ts", fixture + "/index.ts");
const path = upstream + "/assembly/util/scanValueEndSimd.ts";
const original = readFileSync(path, "utf8");
const hand = readFileSync(source + "/hand.ts", "utf8");
const loop = readFileSync(source + "/loop.txt", "utf8");
const begin = original.indexOf("  while (ptr <= srcEnd128) {");
const end = original.indexOf("  while (ptr <= srcEnd16) {", begin);
assert.ok(begin >= 0 && end > begin);
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
execFileSync(resolve("node_modules/.bin/asc"), [
  source + "/hand.ts", "--config", "none", "--enable", "simd", "-O3", "-o", out + "/oracle.wasm",
], { stdio: "inherit", env });
const profiles = ["plain", "swar", "control", "escapes", "bits"];
if (stage === "auto") profiles.push("auto-escapes", "auto-bits", "default");
try {
  for (const mode of profiles) {
    const handMode = mode === "escapes" ? 1 : mode === "bits" ? 2 : 0;
    writeFileSync(path, handMode ? original.slice(0, begin) + loop + original.slice(end) + "\n" + hand : original);
    for (const engine of mode === "plain" || mode === "swar" ? ["v8"] : ["v8", "jsc", "wago"]) {
      const dir = out + "/" + arch + "/" + engine;
      mkdirSync(dir, { recursive: true });
      execFileSync(resolve("node_modules/.bin/asc"), [
        fixture + "/index.ts", "--config", "none", "-O3", "--exportRuntime",
        ...(mode === "swar" ? [] : ["--enable", "simd"]),
        "--transform", upstream + "/transform",
        ...(mode === "plain" ? [] : ["--transform", "./transform"]),
        ...(handMode ? ["--use", "STRUCTURAL_MODE=" + handMode] : []),
        "-o", dir + "/" + mode + ".wasm",
        ...(stage === "auto" && /^(?:auto-)?(?:escapes|bits)$/.test(mode) ? ["-t", dir + "/" + mode + ".wat"] : []),
      ], { stdio: "inherit", env: {
        ...env, JSON_MODE: mode === "swar" ? "SWAR" : "SIMD", JSON_STRICT: "true", JSON_CACHE: "0",
        AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine,
        ...(mode === "default" ? {} : {
          AS_SIMD_JSON_STRUCTURAL: mode.startsWith("auto-") ? mode.slice(5) : "0",
        }),
      } });
    }
    if (mode === "plain" || mode === "swar") {
      for (const engine of ["jsc", "wago"]) {
        mkdirSync(out + "/" + arch + "/" + engine, { recursive: true });
        copyFileSync(out + "/" + arch + "/v8/" + mode + ".wasm",
          out + "/" + arch + "/" + engine + "/" + mode + ".wasm");
      }
    }
  }
} finally {
  writeFileSync(path, original);
}
if (stage === "auto") {
  for (const engine of ["v8", "jsc", "wago"]) {
    const dir = out + "/" + arch + "/" + engine;
    for (const mode of ["escapes", "bits"]) {
      assert.ok(readFileSync(dir + "/auto-" + mode + ".wasm").equals(readFileSync(dir + "/" + mode + ".wasm")),
        arch + "/" + engine + " automatic " + mode + " should match handwritten Wasm");
    }
    const selected = arch === "arm64" && engine !== "wago" ? "bits" : "control";
    assert.ok(readFileSync(dir + "/default.wasm").equals(readFileSync(dir + "/" + selected + ".wasm")),
      arch + "/" + engine + " must emit the qualified default");
  }
}
