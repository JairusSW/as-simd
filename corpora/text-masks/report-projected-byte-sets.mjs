import { reportStreams } from "../report-paired-streams.mjs";

const [build, phase] = process.argv.slice(2);
reportStreams(`${build}/phase-${phase}`, {
  baselines: ["plain", "control", "hand"],
  candidates: ["auto"],
  kernels: ["utf8NonLeading", "hexCandidates", "numberCandidates", "tokenCandidates"],
  profiles: ["plain", "control", "hand", "auto"],
  build,
  bufferPhase: Number(phase),
});
