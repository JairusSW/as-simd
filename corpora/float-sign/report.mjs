import { reportStreams } from "../report-paired-streams.mjs";

reportStreams(process.argv[2], {
  baselines: ["plain", "control", "hand"],
  candidates: ["simd", "gp", "mixed"],
  kernels: ["energyPolarity32", "correlationPolarity32", "energyPolarity64", "separatePolarity32"],
  profiles: ["plain", "control", "hand", "simd", "gp", "mixed"],
  build: process.argv[3],
});
