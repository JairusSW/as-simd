import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";

const [engine = "v8", suite] = process.argv.slice(2);
assert.ok(engine === "v8" || engine === "jsc");
assert.ok(suite === undefined || (engine === "v8" && suite === "binary-cursor"));
const out = suite === "binary-cursor" ? "build/v8-streams-binary-cursor" : `build/${engine}-streams`;
mkdirSync(out, { recursive: true });
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
const profiles = suite === "binary-cursor" ? {
  plain: {},
  hand: {},
  default: {},
  cursor: { AS_SIMD_COMPACT_CURSOR: "large-binary" },
} : engine === "jsc" ? {
  hand: {},
  default: {},
  compact: { AS_SIMD_STREAM_FACTOR: "1" },
  pairs2: { AS_SIMD_STREAM_FACTOR: "2" },
  groups8: { AS_SIMD_STREAM_FACTOR: "8" },
  "inline-constants": { AS_SIMD_LOOP_CONSTANTS: "0" },
  "group-count": { AS_SIMD_COUNT_GROUPS: "1" },
  "end-cursor": { AS_SIMD_STORE_SENTINEL: "unary" },
} : {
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
    env: { ...env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: engine, ...settings },
  });
  if (!arithmetic) modules.push(file);
}
execFileSync(process.execPath, ["corpora/check.mjs", ...modules], { stdio: "inherit" });
execFileSync(process.execPath, ["corpora/stream-order/traps.mjs", "--large-groups",
  ...modules.filter(file => !file.endsWith("/hand.wasm"))], { stdio: "inherit" });
if (suite === "binary-cursor" || engine === "jsc") {
  const digest = profile => createHash("sha256").update(readFileSync(`${out}/${profile}.wasm`)).digest("hex");
  const sha256 = Object.fromEntries(Object.keys(profiles).map(profile => [profile, digest(profile)]));
  assert.equal(new Set(Object.values(sha256)).size, Object.keys(profiles).length);
  function bodies(profile) {
    const wasm = b.readBinary(readFileSync(`${out}/${profile}.wasm`));
    try {
      const bodies = new Map();
      for (let i = 0; i < wasm.getNumExports(); i++) {
        const { name, kind, value } = b.getExportInfo(wasm.getExportByIndex(i));
        if (kind === b.ExternalFunction && !name.startsWith("__"))
          bodies.set(name, b.emitText(b.getFunctionInfo(wasm.getFunction(value)).body));
      }
      return bodies;
    } finally {
      wasm.dispose();
    }
  }
  const unary = ["pcmMagnitude", "lumaBrightness", "thresholdImage", "vectorGain",
    "vectorBias", "complexConjugate", "packedByteSwap"];
  const baseline = bodies("default");
  assert.equal(baseline.size, 24);
  const changed = profile =>
    new Set([...bodies(profile)].filter(([name, body]) => baseline.get(name) !== body).map(([name]) => name));
  if (suite === "binary-cursor") {
    assert.deepEqual(changed("cursor"), new Set(["pcmMix", "pcmResidual", "lumaBlend", "bitmapDifference"]));
    execFileSync(process.execPath, ["corpora/stream-order/traps.mjs", "--large-cursor",
      ...modules.filter(file => !file.endsWith("/hand.wasm"))], { stdio: "inherit" });
  } else {
    for (const profile of ["compact", "pairs2", "groups8", "end-cursor"])
      assert.deepEqual(changed(profile), new Set(unary), profile);
  }
  const manifest = {
    arch: "arm64",
    commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    asc: execFileSync("node_modules/.bin/asc", ["--version"], { encoding: "utf8" }).trim(),
    sha256,
  };
  writeFileSync(`${out}/manifest.json`, JSON.stringify(manifest, null, 2) + "\n");
} else {
  assert.notDeepEqual(readFileSync(`${out}/control.wasm`), readFileSync(`${out}/compact.wasm`));
  assert.deepEqual(readFileSync(`${out}/default.wasm`), readFileSync(`${out}/adaptive.wasm`));
  assert.deepEqual(readFileSync(`${out}/arithmetic-default.wasm`), readFileSync(`${out}/arithmetic-control.wasm`));
}
