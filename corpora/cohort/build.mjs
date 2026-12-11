import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const [arch] = process.argv.slice(2);
assert.ok(arch === "arm64" || arch === "x64");
const out = process.env.AS_SIMD_COHORT_DIR ?? "build/current-cohort/" + arch;
const asc = "node_modules/.bin/asc";
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !key.startsWith("AS_SIMD_") && key !== "WAGO_PLUGINS"));
const profiles = ["plain", "hand", "v8", "jsc", "wago"];
const paths = Object.fromEntries(profiles.map(profile => [profile, out + "/" + profile + ".wasm"]));
mkdirSync(out, { recursive: true });
for (const profile of profiles) {
  const source = profile === "hand" ? "corpora/handwritten/index.ts" : "corpora/applications/index.ts";
  const automatic = profile !== "plain" && profile !== "hand";
  execFileSync(asc, [source, "--config", "none", "--enable", "simd", "-O3", "--exportRuntime",
    ...(automatic ? ["--transform", "./transform"] : []), "-o", paths[profile]], {
    env: automatic ? { ...env, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: profile } : env,
    stdio: "inherit",
  });
}
execFileSync(process.execPath, ["corpora/check.mjs", ...Object.values(paths)], { stdio: "inherit" });
const manifest = {
  arch,
  commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  asc: execFileSync(asc, ["--version"], { encoding: "utf8" }).trim(),
  sha256: Object.fromEntries(profiles.map(profile =>
    [profile, createHash("sha256").update(readFileSync(paths[profile])).digest("hex")])),
};
writeFileSync(out + "/manifest.json", JSON.stringify(manifest, null, 2) + "\n");
