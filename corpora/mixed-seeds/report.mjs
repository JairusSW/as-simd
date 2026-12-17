import { reportStreams } from "../report-paired-streams.mjs";

const selected = process.argv[4] === "selected";
const pipeline = process.argv[4] === "pipeline";
const baselines = selected ? ["control"] : pipeline ? ["plain", "control", "hand", "serial"] : ["plain", "control", "hand"];
reportStreams(process.argv[2], {
  baselines,
  candidates: ["auto"],
  kernels: ["seededIndex", "combineFingerprints", "offsetFingerprint"],
  profiles: pipeline ? [...baselines, "auto"] : ["plain", "control", "hand", "auto"],
  build: process.argv[3],
});
