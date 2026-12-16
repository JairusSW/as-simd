import { reportStreams } from "../report-paired-streams.mjs";

const [build, results = `${build}/results`, mode] = process.argv.slice(2);
const mixed = mode === "mixed";
const rolling = mode === "rolling";
const packing = mode === "packing";
const baselines = rolling || packing ? ["plain", "default", "hand"] :
  mixed ? ["plain", "control", "hand", "bits", "packed"] : ["plain", "control", "hand"];
const candidates = packing ? ["packed-roll"] : rolling ? ["roll1", "roll4"] : mixed ? ["mixed"] : ["bits", "packed"];
reportStreams(results, {
  build,
  baselines,
  candidates,
  profiles: [...new Set([...baselines, ...candidates])],
  kernels: ["openByteMask", "closeChannelMask", "openHeightMask", "darkNeighborhoodMask"],
});
