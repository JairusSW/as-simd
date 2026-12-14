import assert from "node:assert/strict";
import { join } from "node:path";
import { reportDocumentPairs } from "../../document-pairs.mjs";

const [arch, inputDir, results] = process.argv.slice(2);
const sweep = process.env.JSON_STRUCTURAL_SWEEP ?? "default";
const childSweep = sweep === "prefix" || sweep === "prefix-select";
const subdirectory = childSweep ? "prefix" : sweep === "words-wago" ? "wago-qualified" : "";
const profiles = {
  default: ["plain", "control", "swar", "escapes", "bits"],
  experiments: ["bits", "subtract", "classify", "compact"],
  "sparse-events": ["bits", "plain", "empty", "sparse", "leading"],
  "sparse-qualification": ["control", "plain", "auto-sparse"],
  depth: ["auto-bits", "plain", "auto-depth"],
  half: ["shipping", "plain", "auto-half"],
  "half-tail": ["shipping", "plain", "auto-half-tail"],
  prefix: ["default", "plain", "auto-half-prefix", "auto-half-prefix-first"],
  "prefix-select": ["default", "plain", "auto-half-prefix-select"],
  "late-events": ["default", "plain", "classify", "auto-late", "auto-lut"],
  polyfill: ["plain", "polyfill"],
  words: ["plain", "words"],
  "words-vs-polyfill": ["polyfill", "words"],
  "words-packed": ["words", "plain", "words-packed"],
  "words-wago": ["words", "plain", "words-packed"],
};
assert.ok(Object.hasOwn(profiles, sweep));
const modes = profiles[sweep];
reportDocumentPairs({
  arch, inputDir, results,
  modes,
  baselineProfile: sweep === "default" ? "control" : modes[0],
  ...(sweep === "words-wago" ? { jsEngines: [] } : {}),
  kernel: "scan",
  modulePath: (engine, profile) => join("build/json-structural", subdirectory, arch, engine, profile + ".wasm"),
  fixture: childSweep ? name => name.endsWith("_children")
    ? { file: name + ".bin", kernel: "scanChildren", work: bytes => bytes.readUInt32LE(4) }
    : { file: name + ".utf16le", kernel: "scan", work: bytes => bytes.length } : undefined,
  jsName: (engine, profile, input, order) => [engine, input, profile, order].join("-"),
});
