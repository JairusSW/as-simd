import { reportStreams } from "../report-paired-streams.mjs";

reportStreams(process.argv[2], {
  baselines: ["plain", "native", "hand"],
  candidates: ["gp", "mixed"],
  kernels: ["pcgAdvance", "recordTags", "channelProducts", "weightedAccumulate"],
  profiles: ["plain", "native", "hand", "gp", "mixed"],
});
