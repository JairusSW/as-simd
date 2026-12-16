import { reportStreams } from "../report-paired-streams.mjs";

const [build, results = `${build}/results`, mode] = process.argv.slice(2);
const mixed = mode === "mixed";
const rolling = mode === "rolling";
const packing = mode === "packing";
const indexed = mode === "rows-index";
const rows = mode === "rows" || indexed;
const baselines = rolling || packing || rows ? ["plain", "default", "hand"] :
  mixed ? ["plain", "control", "hand", "bits", "packed"] : ["plain", "control", "hand"];
const candidates = indexed ? ["rows-index"] : rows ? ["rows", "rows-chain"] :
  packing ? ["packed-roll"] : rolling ? ["roll1", "roll4"] : mixed ? ["mixed"] : ["bits", "packed"];
reportStreams(results, {
  build,
  baselines,
  candidates,
  profiles: [...new Set([...baselines, ...candidates])],
  engines: indexed ? ["wago"] : undefined,
  inputSpans: rows ? 4 : undefined,
  kernels: rows ? ["dilateMask3x3", "erodeMask4x5", "depthMask4x5", "erodeMask4x9"] :
    ["openByteMask", "closeChannelMask", "openHeightMask", "darkNeighborhoodMask"],
});
