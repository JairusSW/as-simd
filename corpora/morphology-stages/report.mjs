import { reportStreams } from "../report-paired-streams.mjs";

reportStreams(process.argv[2], {
  baselines: ["plain", "control", "hand"],
  candidates: ["auto"],
  kernels: ["openByte", "closePixelChannel", "openHeight", "closeDepth"],
  profiles: ["plain", "control", "hand", "auto"],
});
