import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";

const out = "build/v8-streams";
mkdirSync(out, { recursive: true });
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
const profiles = {
  plain: {},
  hand: {},
  control: { AS_SIMD_STREAM_FACTOR: "4" },
  compact: { AS_SIMD_STREAM_FACTOR: "1" },
  pairs2: { AS_SIMD_STREAM_FACTOR: "2" },
  "no-short-pairs": { AS_SIMD_STREAM_FACTOR: "4", AS_SIMD_STREAM_PRESET: "0" },
  adaptive: { AS_SIMD_STREAM_FACTOR: "adaptive" },
  default: {},
  "arithmetic-control": { AS_SIMD_STREAM_FACTOR: "4" },
  "arithmetic-default": {},
};
const modules = [];
for (const [profile, settings] of Object.entries(profiles)) {
  const file = `${out}/${profile}.wasm`;
  const arithmetic = profile.startsWith("arithmetic-");
  const source = arithmetic ? "corpora/alu-mix/automatic.ts" :
    profile === "hand" ? "corpora/handwritten/index.ts" : "corpora/applications/index.ts";
  const transformed = profile !== "plain" && profile !== "hand";
  execFileSync("node_modules/.bin/asc", [source, "--config", "none", "--enable", "simd", "-O3", "--exportRuntime",
    ...(transformed ? ["--transform", "./transform"] : []), "-o", file], {
    env: { ...env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8", ...settings },
  });
  if (!arithmetic) modules.push(file);
}
execFileSync(process.execPath, ["corpora/check.mjs", ...modules], { stdio: "inherit" });
execFileSync(process.execPath, ["corpora/stream-order/traps.mjs", "--large-groups",
  ...modules.filter(file => !file.endsWith("/hand.wasm"))], { stdio: "inherit" });
assert.notDeepEqual(readFileSync(`${out}/control.wasm`), readFileSync(`${out}/compact.wasm`));
assert.deepEqual(readFileSync(`${out}/default.wasm`), readFileSync(`${out}/adaptive.wasm`));
assert.deepEqual(readFileSync(`${out}/arithmetic-default.wasm`), readFileSync(`${out}/arithmetic-control.wasm`));
