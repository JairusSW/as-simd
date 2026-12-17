import { reportStreams } from "../report-paired-streams.mjs";

const [build, results, phase, ...sizes] = process.argv.slice(2);
const baselines = ["plain", "hand", "control"];
const candidates = ["sparse", "narrow", "auto"];
reportStreams(results, {
  build, baselines, candidates, profiles: [...baselines, ...candidates],
  kernels: ["polynomialStep", "rowOffset", "counterHash", "generatorStep"],
  bufferPhase: Number(phase), sizes: sizes.map(Number),
});
