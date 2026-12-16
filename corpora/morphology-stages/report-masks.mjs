import { reportStreams } from "../report-paired-streams.mjs";

const [build, results = `${build}/results`, mode] = process.argv.slice(2);
const mixed = mode === "mixed";
reportStreams(results, {
  build,
  baselines: mixed ? ["plain", "control", "hand", "bits", "packed"] : ["plain", "control", "hand"],
  candidates: mixed ? ["mixed"] : ["bits", "packed"],
  profiles: ["plain", "control", "hand", "bits", "packed", ...(mixed ? ["mixed"] : [])],
  kernels: ["openByteMask", "closeChannelMask", "openHeightMask", "darkNeighborhoodMask"],
});
