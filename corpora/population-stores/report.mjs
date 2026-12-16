import { reportStreams } from "../report-paired-streams.mjs";

const experiment = process.env.AS_SIMD_POPULATION_STORE_EXPERIMENT === "1";
const extra = ["words", "mixed-words", "staged-words"];
const profiles = ["plain", "control", "hand", "simd", "gp", "mixed"];
reportStreams(process.argv[2], {
  baselines: experiment ? ["plain", "hand", "simd", "mixed"] : ["plain", "control", "hand"],
  candidates: experiment ? extra : ["simd", "gp", "mixed"],
  kernels: ["markIntersection", "markChange", "markUnion"],
  profiles: experiment ? [...profiles, ...extra] : profiles,
  build: process.argv[3],
  bufferPhase: Number(process.env.AS_SIMD_PAIRED_PHASE ?? 0),
});
