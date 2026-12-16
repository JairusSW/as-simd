import assert from "node:assert/strict";
import { reportStreams } from "../report-paired-streams.mjs";

const [out, phase, layout] = process.argv.slice(2);
assert.ok(out && (phase === "0" || phase === "1"), "usage: report.mjs BUILD_DIR PHASE [portable|unboxed]");
const portable = layout === "portable" || layout === "unboxed";
const baselines = portable ? ["plain", layout === "unboxed" ? "word-boxed" : "polyfill", "word-control"] : ["plain", "control", "hand"];
const candidates = portable ? ["word-factored"] : ["factored", "mixed"];
reportStreams(`${out}/phase-${phase}`, {
  baselines,
  candidates,
  kernels: ["counterMerge", "counterResidual", "sensorSum", "pcmDifference"],
  profiles: [...baselines, ...candidates],
  build: out,
  bufferPhase: Number(phase),
});
