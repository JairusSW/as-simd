import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

const [arch] = process.argv.slice(2);
assert.ok(arch === "x64" || arch === "arm64");
const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
for (const engine of ["v8", "jsc", "wago"]) {
  const dir = `build/stream-ternary/${arch}/${engine}`;
  mkdirSync(dir, { recursive: true });
  const modules = [];
  const profiles = ["plain", "hand", "control", "loads4r", "pairs4m", "gp4", "fold4r", "fold8r", "fold16r"];
  const armV8 = arch === "arm64" && engine === "v8";
  if (armV8) profiles.push("auto");
  for (const profile of profiles) {
    const path = `${dir}/${profile}.wasm`;
    const text = `${dir}/${profile}.wat`;
    const folded = profile.startsWith("fold");
    const transformed = profile !== "plain" && profile !== "hand";
    const env = { ...clean, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine };
    if (transformed && profile !== "control" && profile !== "auto") env.AS_SIMD_GROUPED_STORES = profile;
    if (armV8 && profile === "control") env.AS_SIMD_STREAM_PRESET = "0";
    const source = profile === "hand" ? "ternary-hand.ts" : "ternary.ts";
    execFileSync("node_modules/.bin/asc", [`corpora/stream-cursors/${source}`, "--config", "none",
      "--enable", "simd", "--exportRuntime", "-O3",
      ...(transformed ? ["--transform", "./transform"] : []), "-o", path,
      ...(folded ? ["-t", text] : [])], { env });
    modules.push(path);
    if (folded) assert.equal((readFileSync(text, "utf8").match(/loop \$[^ ]+-as-simd-grouped-stores\b/g) ?? []).length, 3, profile);
  }
  if (armV8) assert.deepEqual(readFileSync(`${dir}/auto.wasm`), readFileSync(`${dir}/fold4r.wasm`));
  execFileSync(process.execPath, ["corpora/check.mjs", ...modules], { stdio: "inherit" });
  execFileSync(process.execPath, ["corpora/stream-order/traps.mjs", "--large-groups", ...modules], { stdio: "inherit" });
}
