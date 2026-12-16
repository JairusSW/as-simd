import { reportStreams } from "../report-paired-streams.mjs";

reportStreams(process.argv[2], {
  baselines: ["plain", "control", "hand"],
  candidates: ["auto"],
  kernels: ["priorityOverlay", "gatedDifference", "blockedUnion"],
  profiles: ["plain", "control", "hand", "auto"],
  build: process.argv[3],
  inputSpans: 4,
});
