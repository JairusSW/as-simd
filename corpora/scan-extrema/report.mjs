import { reportStreams } from "../report-paired-streams.mjs";

const layout = process.argv[4] === "layout";
const baselines = ["plain", layout ? "legacy" : "control", "hand"];
const candidates = layout ? ["guarded"] : ["extrema", "any"];
reportStreams(process.argv[2], {
  baselines,
  candidates,
  kernels: ["findControlByte", "findNegativePeak", "findHighCounter"],
  profiles: [...baselines, ...candidates],
  build: process.argv[3],
});
