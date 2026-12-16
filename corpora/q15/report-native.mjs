import { reportStreams } from "../report-paired-streams.mjs";

reportStreams(process.argv[2], {
  baselines: ["plain", "control", "hand"],
  candidates: ["auto"],
  kernels: ["variableWindow", "saturatingMix", "stereoGain", "positiveWindow", "reversePhase"],
  profiles: ["plain", "control", "hand", "auto"],
  build: process.argv[3],
  bufferPhase: Number(process.env.AS_SIMD_PAIRED_PHASE ?? 0),
});
