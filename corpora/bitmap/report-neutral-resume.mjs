import { reportStreams } from "../report-paired-streams.mjs";

const [build, placement, layout, size] = process.argv.slice(2);
reportStreams(`${build}/results/${placement}/${layout}/${size}`, {
  build,
  input: `${build}/pcm/${size}-${layout}.pcm`,
  sizes: [Number(size)],
  outputAlias: placement === "first-input" ? placement : null,
  baselines: ["plain", "control", "vector"],
  candidates: ["resume", "resume-mixed"],
  profiles: ["plain", "control", "vector", "resume", "resume-mixed"],
  kernels: ["bitmapDifference", "pcmMix", "pcmResidual", "bitmapUnion"],
});
