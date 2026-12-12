import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

const [arch, mode, requestedWidth] = process.argv.slice(2);
assert.ok(arch === "x64" || arch === "arm64");
assert.ok(mode === undefined || ["addressing", "addressing-current", "addressing-selected", "fold-pipeline"].includes(mode));
const compareCurrent = mode === "addressing-current";
const selected = mode === "addressing-selected";
assert.ok(!selected || arch === "arm64");
const pipeline = mode === "fold-pipeline";
const addressing = mode !== undefined && !pipeline;
const width = Number(requestedWidth ?? (arch === "arm64" ? 4 : 8));
assert.ok([4, 8, 16].includes(width));
const root = process.env.AS_SIMD_TERNARY_MODULES ??
  (addressing ? "build/stream-ternary-addressing" : pipeline ? "build/stream-ternary-pipeline" : "build/stream-ternary");
const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
for (const engine of ["v8", "jsc", "wago"]) {
  const dir = `${root}/${arch}/${engine}`;
  mkdirSync(dir, { recursive: true });
  const modules = [];
  const profiles = addressing ? ["plain", "hand", "control", "auto"] :
    pipeline ? ["plain", "hand", "control", "fold4pipe", "fold8pipe"] :
    ["plain", "hand", "control", "loads4r", "pairs4m", "gp4", "fold4r", "fold8r", "fold16r"];
  const selectedWidth = pipeline ? 0 : arch === "arm64" && engine === "v8" ? 4 :
    arch === "x64" && (engine === "jsc" || engine === "wago") ? 8 : 0;
  if (!addressing && selectedWidth) profiles.push("auto");
  for (const profile of profiles) {
    const path = `${dir}/${profile}.wasm`;
    const text = `${dir}/${profile}.wat`;
    const group = addressing && !selected && (profile === "auto" || (profile === "control" && !compareCurrent))
      ? `fold${width}r${profile === "auto" ? "end" : ""}`
      : profile !== "control" && profile !== "auto" ? profile : undefined;
    const folded = !!group?.startsWith("fold");
    const transformed = profile !== "plain" && profile !== "hand";
    const env = { ...clean, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine };
    if (transformed && group) env.AS_SIMD_GROUPED_STORES = group;
    if (selected && profile === "control") env.AS_SIMD_FOLD_END_INDEX = "0";
    if (selectedWidth && profile === "control" && !compareCurrent && !selected) env.AS_SIMD_STREAM_PRESET = "0";
    const source = profile === "hand" ? "ternary-hand.ts" : "ternary.ts";
    execFileSync("node_modules/.bin/asc", [`corpora/stream-cursors/${source}`, "--config", "none",
      "--enable", "simd", "--exportRuntime", "-O3",
      ...(transformed ? ["--transform", "./transform"] : []), "-o", path,
      ...(folded ? ["-t", text] : [])], { env });
    modules.push(path);
    if (folded) assert.equal((readFileSync(text, "utf8").match(/loop \$[^ ]+-as-simd-grouped-stores\b/g) ?? []).length, 3, profile);
  }
  if (!addressing && selectedWidth)
    assert.deepEqual(readFileSync(`${dir}/auto.wasm`), readFileSync(`${dir}/fold${selectedWidth}r.wasm`));
  if (selected && engine !== "wago")
    assert.deepEqual(readFileSync(`${dir}/auto.wasm`), readFileSync(`${dir}/control.wasm`));
  else if (addressing) assert.notDeepEqual(readFileSync(`${dir}/auto.wasm`), readFileSync(`${dir}/control.wasm`));
  execFileSync(process.execPath, ["corpora/check.mjs", ...modules], { stdio: "inherit" });
  execFileSync(process.execPath, ["corpora/stream-order/traps.mjs", "--large-groups", ...modules], { stdio: "inherit" });
}
