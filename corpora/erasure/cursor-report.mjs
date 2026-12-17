import { reportStreams } from "../report-paired-streams.mjs";

const [results, build, phase = "0", suite] = process.argv.slice(2);
const mix = suite === "mix";
const baselines = mix ? ["plain", "control", "word-control"] : ["plain", "control", "hand"];
const candidates = mix ? ["gp1", "gp2", "gp3", "word2", "word4", "word8", "word-staged8"] : ["one", "two", "four", "staged4"];
reportStreams(results, {
  baselines,
  candidates,
  kernels: ["recoverTwo"],
  profiles: [...baselines, ...candidates],
  build,
  bufferPhase: Number(phase),
  wagoRoundBytes: (mix ? 4 : 32) * 1024 * 1024,
});
