import { reportStreams } from "../report-paired-streams.mjs";

const [build, results, phase, ...sizes] = process.argv.slice(2);
const sweep = process.env.AS_SIMD_QWORD_ORDER_SWEEP === "1";
const baselines = sweep ? ["plain", "hand", "late"] : ["plain", "hand", "control"];
const candidates = sweep ? ["early", "early-all"] : ["sparse", "narrow", "auto"];
reportStreams(results, {
  build, baselines, candidates, profiles: [...baselines, ...candidates],
  kernels: ["polynomialStep", "rowOffset", "counterHash", "generatorStep"],
  bufferPhase: Number(phase), sizes: sizes.map(Number),
});
