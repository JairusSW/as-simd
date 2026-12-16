import { reportStreams } from "../report-paired-streams.mjs";

reportStreams(process.argv[2], {
  baselines: ["plain", "control", "hand"],
  candidates: ["simd", "gp", "mixed"],
  kernels: ["cardinalityTotal", "hammingTotal", "maskedIntersectionTotal"],
  profiles: ["plain", "control", "hand", "simd", "gp", "mixed"],
  build: process.argv[3],
});
