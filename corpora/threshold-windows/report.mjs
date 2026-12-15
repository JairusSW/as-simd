import { reportStreams } from "../report-paired-streams.mjs";

reportStreams(process.argv[2], {
  baselines: ["plain", "polyfill", "control"],
  candidates: ["auto"],
  kernels: ["brightEdges", "shadowMask", "signedSignal", "lowResidual"],
  profiles: ["plain", "polyfill", "control", "auto"],
});
