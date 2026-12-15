import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync,
  renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const [arch, modeFlag] = process.argv.slice(2);
assert.ok(["arm64", "x64"].includes(arch));
assert.ok(modeFlag === undefined || modeFlag === "--quoted" || modeFlag === "--source-ranges" || modeFlag === "--escape-resume");
const quoted = modeFlag === "--quoted";
const escapeResume = modeFlag === "--escape-resume";
const sourceRanges = modeFlag === "--source-ranges";
const objectForwarding = process.env.JSON_PACKED_OBJECT === "1";
const modelOnly = process.env.JSON_PACKED_SERIALIZE_ONLY === "1";
assert.ok(!sourceRanges || modelOnly);
assert.ok(!objectForwarding || sourceRanges);
const classic = process.env.JSON_PACKED_CLASSIC === "1";
const sibling = resolve(process.env.JSON_AS_DIR ?? "../json-as");
const defaultRoot = quoted ? "build/json-packed-quotes" :
  escapeResume ? "build/json-escape-resume" : "build/json-packed-strings";
const out = resolve(process.env.JSON_PACKED_ROOT ?? defaultRoot);
const upstream = out + "/upstream";
const models = out + "/models";
const revision = process.env.JSON_PACKED_REVISION ?? "05a114f0f7223ee59513ea6c56a856933496fa58";
assert.match(revision, /^[a-f0-9]{40}$/);
mkdirSync(upstream, { recursive: true });
const modelsToBuild = (process.env.JSON_PACKED_MODELS ?? "canada citm_catalog twitter").trim().split(/\s+/);
assert.ok(modelsToBuild.every(name => /^[a-z][a-z0-9_-]*$/.test(name)));
const tree = execFileSync("git", ["-C", sibling, "ls-tree", "--name-only", revision + ":assembly"],
  { encoding: "utf8" }).trim().split("\n");
const assembly = tree.filter(name => !name.startsWith("__")).map(name => "assembly/" + name);
const payloads = modelsToBuild.flatMap(name => [
  "assembly/__benches__/classic/" + name + ".bench.ts",
  "assembly/__benches__/payloads/" + name + ".min.json",
]);
if (!modelOnly && !modelsToBuild.includes("twitter"))
  payloads.push("assembly/__benches__/payloads/twitter.min.json");
const temporary = mkdtempSync(out + "/archive-");
try {
  const archive = temporary + "/source.tar";
  const fd = openSync(archive, "w");
  try {
    execFileSync("git", ["-C", sibling, "archive", revision, ...assembly, ...payloads,
      "bench/simdjson", "lib", "transform", "package.json"], { stdio: ["ignore", fd, "inherit"] });
  } finally {
    closeSync(fd);
  }
  execFileSync("tar", ["-xf", archive, "-C", upstream], { stdio: "inherit" });
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
if (!existsSync(upstream + "/node_modules")) symlinkSync(sibling + "/node_modules", upstream + "/node_modules");
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
const profile = { ...env, JSON_MODE: "SIMD", JSON_STRICT: "true", JSON_CACHE: "0" };
execFileSync(process.execPath, ["corpora/json-as/build-models.mjs", ...modelsToBuild], {
  env: { ...profile, JSON_AS_DIR: upstream, AS_SIMD_MODEL_OUT: models, AS_SIMD_MODEL_PREPARE_ONLY: "1",
    AS_SIMD_CLASSIC: classic ? "1" : "0" },
  stdio: "inherit",
});
if (objectForwarding) for (const name of modelsToBuild) {
  copyFileSync("corpora/json-as/source-ranges/forward.ts", `${models}/${name}.ts`);
  writeFileSync(`${models}/${name}.schema.json`, JSON.stringify({ root: "JSON.Raw", classes: {} }));
}
const fixture = models + "/raw.ts";
writeFileSync(fixture, `
import { serializeShortStringReservedAt_SIMD } from "../upstream/assembly/serialize/simd/string";
export { serializeShortStringReservedAt_SIMD as emit };
import { JSON } from "../upstream/assembly/index";
export function stringify(text: string): string { return JSON.stringify<string>(text); }
export function emitMany(src: usize, sizes: usize, dst: usize, count: u32): usize {
  while (count--) {
    const size = load<u16>(sizes);
    dst = serializeShortStringReservedAt_SIMD(src, size, dst);
    src += size;
    sizes += 2;
  }
  return dst;
}
`);
if (process.env.AS_SIMD_MODEL_PREPARE_ONLY === "1") process.exit(0);

function completed(child, command) {
  return new Promise((succeeded, failed) => {
    child.once("error", failed);
    child.once("exit", (code, signal) => {
      if (code === 0) succeeded();
      else failed(new Error(`${command} exited with ${signal ?? code}`));
    });
  });
}
function compile(args, env) {
  return completed(spawn(resolve("node_modules/.bin/asc"), args, { stdio: "inherit", env }), `ASC for ${args.at(-1)}`);
}
const engines = ["v8", "jsc", "wago"];
for (const engine of engines) mkdirSync(out + "/" + arch + "/" + engine, { recursive: true });
const modes = escapeResume ? ["plain", "control", "low", "both"] :
  sourceRanges ? [...(objectForwarding ? ["plain", "control"] : []), "scan", "fast", "signed"] :
  quoted ? ["plain", "control", "simd", "quoted"] : ["plain", "control", "gp", "simd", "both"];
for (const mode of modes) {
  const handMode = quoted || escapeResume ? undefined : { gp: 1, simd: 2, both: 3 }[mode];
  for (const name of modelOnly && !escapeResume ? modelsToBuild : ["raw", ...modelsToBuild]) {
    const output = engine => out + "/" + arch + "/" + engine + "/" + name + "-" + mode + ".wasm";
    await Promise.all((mode === "plain" ? ["v8"] : engines).map(async engine => {
      const args = [models + "/" + name + ".ts", "--config", "none", "--enable", "simd", "-O3",
        "--exportRuntime", ...(classic ? ["--enable", "bulk-memory", "--noAssert", "--uncheckedBehavior", "always"] : []),
        "--transform", upstream + "/transform",
        ...(handMode ? ["--transform", resolve("corpora/json-as/packed-strings/patch.mjs")] : []),
        ...(mode === "plain" ? [] : ["--transform", "./transform"]),
        ...(sourceRanges && mode !== "plain" ? ["--transform", "./corpora/json-as/source-ranges/transform.mjs"] : []),
        ...(handMode ? ["--use", "PACKED_STRING_MODE=" + handMode] : []),
        "-o", output(engine)];
      await compile(args, { ...profile, AS_SIMD_ENGINE: engine, AS_SIMD_TARGET: arch,
        ...(quoted && { AS_SIMD_PACKED_JSON_STRINGS: mode }),
        ...(escapeResume && { AS_SIMD_JSON_ESCAPE_RESUME: mode }),
        ...(sourceRanges && { AS_SIMD_JSON_RAW_RANGES: mode === "scan" ? "1" : mode }) });
      if (classic) {
        const optimized = `${output(engine)}.optimized`;
        execFileSync("wasm-opt", [output(engine), "-o", optimized, "-O4", "-tnh", "-iit", "-ifwl", "-s", "0",
          "--enable-simd", "--enable-bulk-memory", "--enable-nontrapping-float-to-int", "--enable-tail-call",
          "--enable-sign-ext", "--enable-mutable-globals"], { stdio: "inherit" });
        renameSync(optimized, output(engine));
      }
    }));
    if (mode === "plain")
      for (const engine of ["jsc", "wago"]) copyFileSync(output("v8"), output(engine));
  }
}
if (escapeResume) for (const engine of engines) {
  const dir = out + "/" + arch + "/" + engine;
  const modules = ["control", "low", "both"].map(mode =>
    readFileSync(`${dir}/raw-${mode}.wasm`).toString("base64"));
  assert.equal(new Set(modules).size, modules.length, `${engine} raw escape resumes`);
}
if (quoted && !modelOnly) for (const engine of engines) {
  const dir = out + "/" + arch + "/" + engine;
  for (const mode of ["simd", "quoted"])
    assert.ok(!readFileSync(`${dir}/raw-${mode}.wasm`).equals(readFileSync(`${dir}/raw-control.wasm`)),
      `${engine}/${mode} must change the raw serializer`);
}
if (objectForwarding) for (const engine of engines) for (const name of modelsToBuild) {
  const dir = out + "/" + arch + "/" + engine;
  const control = readFileSync(`${dir}/${name}-control.wasm`);
  for (const mode of ["scan", "fast", "signed"])
    assert.ok(!control.equals(readFileSync(`${dir}/${name}-${mode}.wasm`)), `${engine}/${name}/${mode} must reach the source scanner`);
}
