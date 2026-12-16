import { reportStreams } from "../report-paired-streams.mjs";

reportStreams(process.argv[2], {
  baselines: ["plain", "control", "hand"],
  candidates: ["lanes", "packed"],
  kernels: ["audioClipCount", "floatSampleSummary", "telemetryCount", "integerWatermark"],
  profiles: ["plain", "control", "hand", "lanes", "packed"],
  build: process.argv[3],
});
