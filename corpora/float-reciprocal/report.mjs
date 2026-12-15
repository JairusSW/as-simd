import { reportStreams } from "../report-paired-streams.mjs";

reportStreams(process.argv[2], {
  baselines: ["plain", "control", "hand"],
  candidates: ["auto"],
  kernels: ["stereoPcm", "imageChannels", "unitConversion", "distanceBinning"],
  profiles: ["plain", "control", "hand", "auto"],
});
