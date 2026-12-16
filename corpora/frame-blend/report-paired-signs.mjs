import { reportStreams } from "../report-paired-streams.mjs";

const build = process.argv[2];
const raw = process.argv[3] ?? `${build}/results`;
reportStreams(raw, {
  build,
  baselines: ["plain", "control", "hand"],
  candidates: ["narrow", "shuffle", "mixed"],
  profiles: ["plain", "control", "hand", "narrow", "shuffle", "mixed"],
  kernels: ["depthFloor", "pcmNoiseGate", "pcmMixSign", "residual32Sign"],
});
