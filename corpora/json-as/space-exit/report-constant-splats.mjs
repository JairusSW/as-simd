import { reportStreams } from "../../report-paired-streams.mjs";

const [build, phase] = process.argv.slice(2);
reportStreams(`${build}/phase-${phase}`, {
  kernels: ["scanIndentRuns"],
  profiles: ["plain", "swar-control", "swar"],
  baselines: ["plain", "swar-control"],
  candidates: ["swar"],
  build,
  bufferPhase: Number(phase),
});
