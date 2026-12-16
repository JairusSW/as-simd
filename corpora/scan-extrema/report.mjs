import { reportStreams } from "../report-paired-streams.mjs";

reportStreams(process.argv[2], {
  baselines: ["plain", "control", "hand"],
  candidates: ["extrema", "any"],
  kernels: ["findControlByte", "findNegativePeak", "findHighCounter"],
  profiles: ["plain", "control", "hand", "extrema", "any"],
  build: process.argv[3],
});
