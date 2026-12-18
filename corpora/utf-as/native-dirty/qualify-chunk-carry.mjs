import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const baseline = "3d863f6856d217f6258c98348518183d65c05a22";
const upstreamRevision = "ed2a0b277ac90850c644b6d5f99c4f6c139a0345";
const dir = "build/chunk-carry";
const upstream = process.env.UTF_CHUNK_SOURCE ?? dir + "/upstream";
const previous = process.env.UTF_CHUNK_PREVIOUS ?? dir + "/prior/transform";
const inputs = process.env.UTF_CHUNK_INPUTS ?? "../json-as/assembly/__benches__/payloads";
const source = "corpora/utf-as/native-dirty";
const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const asc = resolve("node_modules/.bin/asc");

function extract(directory, args) {
  mkdirSync(directory, { recursive: true });
  const tar = execFileSync("git", args, { maxBuffer: 16 * 1024 * 1024 });
  execFileSync("tar", ["-xf", "-", "-C", directory], { input: tar });
}
if (!process.env.UTF_CHUNK_SOURCE) extract(upstream, [
  "-C", process.env.UTF_AS_DIR ?? "../utf-as", "archive", upstreamRevision, "assembly",
]);
if (!process.env.UTF_CHUNK_PREVIOUS) extract(dir + "/prior", ["archive", baseline, "assembly", "transform/package.json", "transform/lib"]);
copyFileSync("corpora/utf-as/validator/public-entry.ts", upstream + "/entry.ts");
copyFileSync(source + "/masks-entry.ts", upstream + "/masks-entry.ts");

function build(entry, output, env, transform) {
  execFileSync(asc, [upstream + "/" + entry, "--config", "none", "--enable", "simd", "-O3",
    ...(entry === "entry.ts" ? ["--exportRuntime"] : []),
    ...(transform ? ["--transform", transform] : []), "-o", dir + "/" + output + ".wasm"], {
    stdio: "inherit", env: { ...clean, ...env },
  });
  return hash(readFileSync(dir + "/" + output + ".wasm"));
}

build("masks-entry.ts", "masks-plain", {});
const masks = { AS_SIMD_TARGET: "x64", AS_SIMD_UTF8_DIRTY_BLOCKS: "merged" };
const maskHash = build("masks-entry.ts", "masks-new", masks, "./transform");
assert.equal(maskHash, build("masks-entry.ts", "masks-prior", masks, previous));
const variants = [];
for (const [arch, engine, manual] of [
  ["arm64", "v8"], ["arm64", "jsc"], ["arm64", "wago"], ["x64", "v8"], ["x64", "jsc"], ["x64", "wago"],
  ["arm64", "v8", true], ["x64", "wago", true],
]) {
  const env = { AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine,
    ...(manual ? { AS_SIMD_UTF8_DIRTY_BLOCKS: "merged" } : {}) };
  const name = `${arch}-${engine}${manual ? "-merged" : ""}`;
  const current = build("entry.ts", name, env, "./transform");
  const prior = build("entry.ts", name + "-prior", env, previous);
  assert.equal(current, prior, name);
  variants.push({ arch, engine, mode: manual ? "merged" : "default", name, sha256: current });
}
build("entry.ts", "x64-plain", {});
for (const engine of ["v8", "jsc"]) {
  build("entry.ts", `x64-${engine}-carry-off`, {
    AS_SIMD_TARGET: "x64", AS_SIMD_ENGINE: engine, AS_SIMD_UTF8_DIRTY_BLOCKS: "0",
  }, "./transform");
}
for (const runner of [process.execPath, ...(process.env.UTF_CHUNK_BUN ? [process.env.UTF_CHUNK_BUN] : [])]) {
  execFileSync(runner, [source + "/check.mjs", dir + "/masks-plain.wasm", dir + "/masks-new.wasm"], { stdio: "inherit" });
  execFileSync(runner, ["corpora/utf-as/validator/run.mjs", dir, inputs, "check", ...variants.map(row => row.name)], {
    stdio: "inherit", env: { ...clean, AS_SIMD_UTF8_MANAGED_INPUT: "1" },
  });
}
writeFileSync(dir + "/verified.json", JSON.stringify({
  baseline, upstreamRevision, compiler: execFileSync(asc, ["--version"], { encoding: "utf8" }).trim(),
  maskHash, variants,
}, null, 2) + "\n");
console.log(`Matched the previous Wasm in all ${variants.length} public profiles and the exact-mask entry.`);
