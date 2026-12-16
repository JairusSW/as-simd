import assert from "node:assert/strict";
import { reportStreams } from "../report-paired-streams.mjs";

const [out, phase] = process.argv.slice(2);
assert.ok(out && (phase === "0" || phase === "1"), "usage: report.mjs BUILD_DIR PHASE");
reportStreams(`${out}/phase-${phase}`, {
  baselines: ["plain", "control", "hand"],
  candidates: ["factored", "mixed"],
  kernels: ["counterMerge", "counterResidual", "sensorSum", "pcmDifference"],
  profiles: ["plain", "control", "hand", "factored", "mixed"],
  build: out,
  bufferPhase: Number(phase),
});
