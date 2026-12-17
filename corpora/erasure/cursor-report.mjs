import { reportStreams } from "../report-paired-streams.mjs";

const [results, build, phase = "0", suite] = process.argv.slice(2);
const mix = suite === "mix";
const portable = suite === "portable";
const update = suite === "parity-update";
const native = suite === "parity-native";
const baselines = native ? ["plain", "control", "hand-simd"] :
  update ? ["plain", "control", "polyfill", "words", "hand", "hand-simd", "mixed-p", "mixed-q"] :
  portable ? ["plain", "control", "polyfill", "words", "hand"] :
  mix ? ["plain", "control", "word-control"] : ["plain", "control", "hand"];
const candidates = native ? ["native"] : update ? ["auto"] : portable ? ["auto", "pair1", "pair2", "pair4", "staged4"] :
  mix ? ["gp1", "gp2", "gp3", "word2", "word4", "word8", "word-staged8"] : ["one", "two", "four", "staged4"];
const options = {
  baselines,
  candidates,
  kernels: [update || native ? "updateParity" : "recoverTwo"],
  profiles: [...baselines, ...candidates],
  build,
  bufferPhase: Number(phase),
  wagoRoundBytes: (portable || update || native ? 1 : mix ? 4 : 32) * 1024 * 1024,
  jsRoundBytes: (portable || update || native ? 1 : 4) * 1024 * 1024,
};
reportStreams(results, options);
if (update) {
  console.log();
  reportStreams(results, { ...options, baselines: ["hand-simd"], candidates: ["mixed-p", "mixed-q"] });
}
