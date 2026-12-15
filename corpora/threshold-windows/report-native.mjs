import { reportStreams } from "../report-paired-streams.mjs";

reportStreams(process.argv[2], {
  engines: ["v8", "jsc"],
  baselines: ["plain", "control"],
  candidates: ["tree", "mask"],
  kernels: ["brightEdges", "shadowMask", "signedSignal", "lowResidual"],
  profiles: ["plain", "control", "tree", "mask"],
});
