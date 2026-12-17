import { reportStreams } from "../report-paired-streams.mjs";

const [results, build, phase = "0"] = process.argv.slice(2);
const baselines = ["plain", "control", "hand"];
const candidates = ["one", "two", "four", "staged4"];
reportStreams(results, {
  baselines,
  candidates,
  kernels: ["recoverTwo"],
  profiles: [...baselines, ...candidates],
  build,
  bufferPhase: Number(phase),
  wagoRoundBytes: 32 * 1024 * 1024,
});
