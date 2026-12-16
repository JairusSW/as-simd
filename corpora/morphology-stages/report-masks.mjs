import { reportStreams } from "../report-paired-streams.mjs";

const build = process.argv[2];
reportStreams(process.argv[3] ?? `${build}/results`, {
  build,
  baselines: ["plain", "control", "hand"],
  candidates: ["bits", "packed"],
  profiles: ["plain", "control", "hand", "bits", "packed"],
  kernels: ["openByteMask", "closeChannelMask", "openHeightMask", "darkNeighborhoodMask"],
});
