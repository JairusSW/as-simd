import { reportStreams } from "../report-paired-streams.mjs";

const [build, results, phase, ...sizes] = process.argv.slice(2);
const baselines = ["plain", "hand", "control", "words"];
const candidates = ["vector", "all-words", "split", "parallel", "split-parallel"];
reportStreams(results, {
  build, baselines, candidates, profiles: [...baselines, ...candidates],
  kernels: ["maskedFingerprint"], bufferPhase: Number(phase), sizes: sizes.map(Number),
  input: process.env.AS_SIMD_MASKED_INPUT ?? "corpora/applications/buffers.ts",
});
