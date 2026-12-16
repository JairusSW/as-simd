import { reportStreams } from "../report-paired-streams.mjs";

const selected = process.argv[4] === "selected";
reportStreams(process.argv[2], {
  baselines: selected ? ["control"] : ["plain", "control", "hand"],
  candidates: ["auto"],
  kernels: ["seededIndex", "combineFingerprints", "offsetFingerprint"],
  profiles: ["plain", "control", "hand", "auto"],
  build: process.argv[3],
});
