import assert from "node:assert/strict";
import { join } from "node:path";
import { reportDocumentPairs } from "../../document-pairs.mjs";

const [arch, inputDir, results] = process.argv.slice(2);
const sweep = process.env.JSON_STRUCTURAL_SWEEP ?? "default";
const profiles = {
  default: ["plain", "control", "swar", "escapes", "bits"],
  experiments: ["bits", "subtract", "classify", "compact"],
  "sparse-events": ["bits", "plain", "empty", "sparse", "leading"],
  "sparse-qualification": ["control", "plain", "auto-sparse"],
  depth: ["auto-bits", "plain", "auto-depth"],
  half: ["shipping", "plain", "auto-half"],
  "half-tail": ["shipping", "plain", "auto-half-tail"],
  "late-events": ["default", "plain", "classify", "auto-late", "auto-lut"],
  polyfill: ["plain", "polyfill"],
  words: ["plain", "words"],
  "words-vs-polyfill": ["polyfill", "words"],
};
assert.ok(Object.hasOwn(profiles, sweep));
const modes = profiles[sweep];
reportDocumentPairs({
  arch, inputDir, results,
  modes,
  baselineProfile: sweep === "default" ? "control" : modes[0],
  kernel: "scan",
  modulePath: (engine, profile) => join("build/json-structural", arch, engine, profile + ".wasm"),
  jsName: (engine, profile, input, order) => [engine, input, profile, order].join("-"),
});
