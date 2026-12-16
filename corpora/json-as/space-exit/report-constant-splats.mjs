import { reportStreams } from "../../report-paired-streams.mjs";

const [build, phase, mode] = process.argv.slice(2);
const control = mode === "union" ? "union-control" : "swar-control";
reportStreams(`${build}/phase-${phase}`, {
  kernels: ["scanIndentRuns"],
  profiles: ["plain", control, "swar"],
  baselines: ["plain", control],
  candidates: ["swar"],
  build,
  bufferPhase: Number(phase),
});
