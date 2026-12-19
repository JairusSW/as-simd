import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import binaryen from "assemblyscript/binaryen";

const out = "build/x64-swar-saturation-check";
mkdirSync(out, { recursive: true });
const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));
function compile(name, simd, optimized, saturation) {
  const file = `${out}/${name}.wasm`;
  const env = { ...clean, AS_SIMD_TARGET: "x64" };
  if (saturation !== undefined) env.AS_SIMD_WORD_SAT_STREAM = saturation;
  execFileSync("node_modules/.bin/asc", [
    "corpora/applications/index.ts", "--config", "none", simd ? "--enable" : "--disable", "simd",
    "-O3", "--exportRuntime", ...(optimized ? ["--transform", "./transform"] : []), "-o", file,
  ], { env, stdio: "inherit" });
  return file;
}
function bodies(path) {
  const module = binaryen.readBinary(readFileSync(path));
  try {
    const result = new Map();
    for (let i = 0; i < module.getNumExports(); i++) {
      const { name, kind, value } = binaryen.getExportInfo(module.getExportByIndex(i));
      if (kind === binaryen.ExternalFunction && !name.startsWith("__"))
        result.set(name, binaryen.emitText(binaryen.getFunctionInfo(module.getFunction(value)).body));
    }
    return result;
  } finally {
    module.dispose();
  }
}
const plain = compile("plain", true, false);
const native = compile("native", true, true);
const nativeDisabled = compile("native-disabled", true, true, "0");
const previous = compile("previous", false, true, "0");
const current = compile("current", false, true);
const explicit = compile("explicit", false, true, "multiply-mask-word");
assert.deepEqual(readFileSync(native), readFileSync(nativeDisabled));
assert.deepEqual(readFileSync(current), readFileSync(explicit));
const before = bodies(previous), after = bodies(current);
assert.deepEqual([...before.keys()], [...after.keys()]);
assert.deepEqual([...before.keys()].filter(name => before.get(name) !== after.get(name)), ["pcmMix"]);
execFileSync(process.execPath, ["corpora/check.mjs", plain, native, previous, current], { stdio: "inherit" });
execFileSync(process.execPath, ["corpora/stream-order/traps.mjs", "--large-groups", "--kernels=pcmMix",
  plain, previous, current], { stdio: "inherit" });
console.log("AMD64 target-only SWAR saturation changes only signed PCM mix and preserves native SIMD, outputs, and traps.");

// Exercise the same rule on an independent source with signed byte and
// halfword add/sub kernels, including partial writes before a trap.
const packed = `${out}/packed`;
mkdirSync(packed, { recursive: true });
for (const [name, simd, saturation] of [["plain", true, undefined], ["control", false, "0"],
    ["streamed", false, undefined]]) {
  const env = { ...clean, AS_SIMD_TARGET: "x64" };
  if (saturation !== undefined) env.AS_SIMD_WORD_SAT_STREAM = saturation;
  execFileSync("node_modules/.bin/asc", ["corpora/saturating-mix/packed/plain.ts", "--config", "none",
    simd ? "--enable" : "--disable", "simd", "-O3", "--exportRuntime",
    ...(simd ? [] : ["--transform", "./transform"]), "-o", `${packed}/${name}.wasm`],
  { env, stdio: "inherit" });
}
const packedBefore = bodies(`${packed}/control.wasm`), packedAfter = bodies(`${packed}/streamed.wasm`);
assert.ok([...packedBefore.keys()].some(name => packedBefore.get(name) !== packedAfter.get(name)));
execFileSync(process.execPath, ["corpora/saturating-mix/packed/check.mjs", packed, "--stream", "streamed", "control"],
  { stdio: "inherit" });
execFileSync(process.execPath, ["corpora/stream-order/traps.mjs", "--large-groups",
  "--kernels=mix16,difference16,mix8,difference8", `${packed}/plain.wasm`, `${packed}/control.wasm`,
  `${packed}/streamed.wasm`], { stdio: "inherit" });
console.log("Independent signed byte and halfword streams preserve lane results and trap prefixes.");
