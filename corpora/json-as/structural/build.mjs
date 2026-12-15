import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { classifyBrackets } from "./classify.mjs";
import { scheduleSparseEvents } from "./sparse-events.mjs";
import { jsonStructuralWordHelpers } from "../../../transform/lib/json-structural-words.js";

const [arch, stage] = process.argv.slice(2);
const childStage = stage === "prefix" || stage === "prefix-select";
const wagoWords = stage === "words-wago";
const laneEquality = stage === "lane-equality";
assert.ok(["arm64", "x64"].includes(arch));
const out = resolve("build/json-structural");
const modules = out + (childStage ? "/prefix/" : wagoWords ? "/wago-qualified/" :
  laneEquality ? "/lane-equality/" : "/") + arch;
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
if (laneEquality) {
  writeFileSync(fixture + "/index.ts", readFileSync(fixture + "/index.ts", "utf8") + `
export function scanBytes(ptr: usize, bytes: u32): usize { return scan(ptr, bytes) - ptr; }
`);
}
if (childStage) {
  copyFileSync(source + "/children.ts", fixture + "/children.ts");
  writeFileSync(fixture + "/index.ts",
    readFileSync(fixture + "/index.ts", "utf8") + 'export { scanChildren, checkChildren } from "./children";\n');
}
const path = upstream + "/assembly/util/scanValueEndSimd.ts";
const original = readFileSync(path, "utf8");
const dispatcherPath = upstream + "/assembly/index.ts";
const originalDispatcher = readFileSync(dispatcherPath, "utf8");
const simdDispatch = "if (ASC_FEATURE_SIMD) return scanValueEnd_SIMD<T>(ptr, srcEnd);";
assert.equal(originalDispatcher.split(simdDispatch).length, 2);
const hand = readFileSync(source + "/hand.ts", "utf8");
const loop = readFileSync(source + "/loop.txt", "utf8");
const experiments = ["subtract", "classify", "compact"];
const sparseEvents = ["empty", "sparse", "leading"];
const subtract = readFileSync(source + "/subtract.ts", "utf8");
const begin = original.indexOf("  while (ptr <= srcEnd128) {");
const end = original.indexOf("  while (ptr <= srcEnd16) {", begin);
assert.ok(begin >= 0 && end > begin);
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
const oracleSource = fixture + "/oracle.ts";
writeFileSync(oracleSource, hand + "\n" + subtract + jsonStructuralWordHelpers + `
const COMMA = 44, BRACE_RIGHT = 125, BRACKET_RIGHT = 93;
export function wordClasses(word: u64): u64 { return __jsonWordClasses(word); }
export function packedWordClasses(word: u64): u64 { return __jsonWordPackedClasses(word); }
export function packNibbles(group: u64, shift: i32): u64 { return __jsonWordPackNibbles(group, shift); }
`);
execFileSync(resolve("node_modules/.bin/asc"), [
  oracleSource, "--config", "none", "--enable", "simd", "-O3", "-o", out + "/oracle.wasm",
], { stdio: "inherit", env });
const profiles = stage === "words" ? ["words", "words-packed", "default-words"] :
  stage === "words-packed" ? ["plain", "words", "words-packed", "default-words"] :
  wagoWords ? ["plain", "words", "words-packed", "default-words"] :
  stage === "depth" ? ["plain", "auto-bits", "auto-depth"] :
  stage === "half" ? ["plain", "shipping", "auto-half"] :
  stage === "half-tail" ? ["plain", "shipping", "auto-half-tail", "default"] :
  stage === "prefix" ? ["plain", "default", "auto-half-prefix", "auto-half-prefix-first"] :
  stage === "prefix-select" ? ["plain", "default", "auto-half-prefix-select"] :
  stage === "late-events" ? ["plain", "default", "classify", "auto-late", "auto-lut", "shipping"] :
  stage === "classify" ? ["classify", "auto-classify"] :
  laneEquality ? ["plain", "lane-control", "lane-folded"] :
  stage === "auto-sparse" ? ["plain", "control", "sparse", "auto-sparse", "default"] :
  stage === "sparse-events" ? ["plain", "bits", ...sparseEvents] :
  stage === "experiments" ? [...experiments, "polyfill"] : ["plain", "swar", "control", "escapes", "bits"];
if (stage === "auto") {
  profiles.push("auto-escapes", "auto-bits", "default");
  if (arch === "arm64") profiles.push("auto-sparse", "auto-late", "auto-half-tail");
}
try {
  for (const mode of profiles) {
    const wordDefault = mode === "default-words";
    const forceScanner = mode === "polyfill" || mode === "words" || wordDefault || mode === "words-packed";
    const noSimd = mode === "swar" || forceScanner;
    writeFileSync(dispatcherPath, forceScanner ?
      originalDispatcher.replace(simdDispatch, "if (true) return scanValueEnd_SIMD<T>(ptr, srcEnd);") :
      originalDispatcher);
    const handMode = mode === "escapes" ? 1 :
      mode === "bits" || experiments.includes(mode) || sparseEvents.includes(mode) ? 2 : 0;
    const pairedClasses = mode === "classify" || mode === "compact";
    const oneSubtract = mode === "subtract" || mode === "compact";
    let body = pairedClasses ? classifyBrackets(loop) : loop;
    if (oneSubtract) body = body.replace("__structuralOddFollowers(", "__structuralSubtract(");
    if (sparseEvents.includes(mode)) body = scheduleSparseEvents(body, mode);
    writeFileSync(path, handMode ?
      original.slice(0, begin) + body + original.slice(end) + "\n" + hand + (oneSubtract ? "\n" + subtract : "") :
      original);
    const common = !wagoWords && (mode === "plain" || noSimd && !wordDefault);
    for (const engine of wagoWords ? ["wago"] : common ? ["v8"] : ["v8", "jsc", "wago"]) {
      const dir = modules + "/" + engine;
      const previous = arch === "arm64" ? engine === "wago" ? "sparse" : "bits" : "0";
      const wideDefault = arch === "arm64" ? engine === "wago" ? "sparse" : "late" : "0";
      const maskSchedule = stage === "late-events" && mode === "default" ? previous :
        mode === "shipping" ? wideDefault : mode === "default" || wordDefault || laneEquality ? undefined :
          mode.startsWith("auto-") ? mode.slice(5) : forceScanner && mode !== "polyfill" ? mode : "0";
      mkdirSync(dir, { recursive: true });
      execFileSync(resolve("node_modules/.bin/asc"), [
        fixture + "/index.ts", "--config", "none", "-O3", "--exportRuntime",
        ...(noSimd ? [] : ["--enable", "simd"]),
        "--transform", upstream + "/transform",
        ...(mode === "plain" ? [] : ["--transform", "./transform"]),
        ...(handMode ? ["--use", "STRUCTURAL_MODE=" + handMode] : []),
        "-o", dir + "/" + mode + ".wasm",
        ...(stage === "auto" && /^(?:auto-)?(?:escapes|bits)$/.test(mode) ? ["-t", dir + "/" + mode + ".wat"] : []),
      ], { stdio: "inherit", env: {
        ...env, JSON_MODE: mode === "swar" ? "SWAR" : "SIMD", JSON_STRICT: "true", JSON_CACHE: "0",
        AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine,
        ...(laneEquality ? { AS_SIMD_LANE_EQUALITY: mode === "lane-folded" ? "1" : "0" } : {}),
        ...(maskSchedule === undefined ? {} : { AS_SIMD_JSON_STRUCTURAL: maskSchedule }),
      } });
    }
    if (common) {
      for (const engine of ["jsc", "wago"]) {
        mkdirSync(modules + "/" + engine, { recursive: true });
        copyFileSync(modules + "/v8/" + mode + ".wasm", modules + "/" + engine + "/" + mode + ".wasm");
      }
    }
  }
} finally {
  writeFileSync(dispatcherPath, originalDispatcher);
  writeFileSync(path, original);
}
if (stage === "words" || stage === "words-packed" || wagoWords) {
  const engine = wagoWords ? "wago" : "v8";
  const dir = `${modules}/${engine}`;
  const expected = arch === "arm64" ? "words-packed" : "words";
  assert.deepEqual(readFileSync(`${dir}/default-words.wasm`), readFileSync(`${dir}/${expected}.wasm`),
    `${arch}/${engine} must select ${expected} by default when SIMD is unavailable`);
}
if (stage === "words-packed" || wagoWords) {
  const dir = modules + (wagoWords ? "/wago" : "/v8");
  const multiplies = ["words", "words-packed"].map(profile => {
    const path = dir + "/" + profile + ".wasm";
    execFileSync("wasm-tools", ["validate", "--features", "all,-simd,-relaxed-simd", path]);
    const wat = execFileSync("wasm-tools", ["print", path], { encoding: "utf8" });
    return wat.match(/\bi64\.mul\b/g)?.length ?? 0;
  });
  assert.ok(multiplies[1] > 0 && multiplies[1] < multiplies[0],
    arch + " packed class gathering must use fewer multiplications");
}
if (childStage) {
  for (const engine of ["v8", "jsc", "wago"]) {
    const dir = out + "/prefix/" + arch + "/" + engine;
    const variants = stage === "prefix" ? ["auto-half-prefix", "auto-half-prefix-first"] : ["auto-half-prefix-select"];
    const profiles = ["default", ...variants]
      .map(name => readFileSync(dir + "/" + name + ".wasm").toString("base64"));
    assert.equal(new Set(profiles).size, profiles.length, engine + " must emit distinct prologues");
  }
}
if (stage === "depth" || stage === "half" || stage === "half-tail") {
  for (const engine of ["v8", "jsc", "wago"]) {
    const dir = out + "/" + arch + "/" + engine;
    const baseline = stage === "depth" ? "auto-bits" : "shipping";
    assert.ok(!readFileSync(dir + "/auto-" + stage + ".wasm").equals(readFileSync(dir + "/" + baseline + ".wasm")),
      arch + "/" + engine + " " + stage + " scheduler should change the scanner");
    if (stage === "half-tail") {
      const selected = arch === "arm64" && engine === "v8" ? "auto-half-tail" : "shipping";
      assert.deepEqual(readFileSync(dir + "/default.wasm"), readFileSync(dir + "/" + selected + ".wasm"),
        arch + "/" + engine + " must emit the qualified default");
    }
  }
}
if (stage === "late-events") {
  for (const engine of ["v8", "jsc", "wago"]) {
    const dir = out + "/" + arch + "/" + engine;
    const profiles = ["default", "classify", "auto-late", "auto-lut"].map(name => readFileSync(dir + "/" + name + ".wasm"));
    assert.equal(new Set(profiles.map(module => module.toString("base64"))).size, profiles.length,
      arch + "/" + engine + " should build distinct classifiers");
    const selected = arch === "arm64" && engine !== "wago" ? "auto-late" : "default";
    assert.deepEqual(readFileSync(dir + "/shipping.wasm"), readFileSync(dir + "/" + selected + ".wasm"),
      arch + "/" + engine + " should select the measured profile");
  }
}
if (stage === "classify" || stage === "auto" || stage === "auto-sparse") {
  const modes = stage === "classify" ? ["classify"] : stage === "auto-sparse" ? ["sparse"] : ["escapes", "bits"];
  for (const engine of ["v8", "jsc", "wago"]) {
    const dir = out + "/" + arch + "/" + engine;
    for (const mode of modes) {
      assert.ok(readFileSync(dir + "/auto-" + mode + ".wasm").equals(readFileSync(dir + "/" + mode + ".wasm")),
        arch + "/" + engine + " automatic " + mode + " should match handwritten Wasm");
    }
    if (stage === "auto" || (stage === "auto-sparse" && engine === "wago")) {
      const selected = arch === "arm64"
        ? engine === "wago" ? "auto-sparse" : engine === "v8" ? "auto-half-tail" : "auto-late" : "control";
      assert.ok(readFileSync(dir + "/default.wasm").equals(readFileSync(dir + "/" + selected + ".wasm")),
        arch + "/" + engine + " must emit the qualified default");
    }
  }
}
