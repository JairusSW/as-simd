import { reportStreams } from "../report-paired-streams.mjs";

reportStreams(process.argv[2], {
  baselines: ["plain", "control", "hand"],
  candidates: ["auto"],
  kernels: ["consensusMask", "disagreementMask", "unanimousMask", "maskedAgreement"],
  profiles: ["plain", "control", "hand", "auto"],
  build: process.argv[3],
});
