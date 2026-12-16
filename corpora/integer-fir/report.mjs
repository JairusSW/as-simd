import { reportStreams } from "../report-paired-streams.mjs";

const [results, build, phase = "0"] = process.argv.slice(2);
const baselines = ["plain", "control", "hand"];
const candidates = ["auto", "roll2", "roll4"];
reportStreams(results, {
  baselines,
  candidates,
  kernels: ["smoothPcm", "slopePcm", "channelFir"],
  profiles: [...baselines, ...candidates],
  build,
  bufferPhase: Number(phase),
});
