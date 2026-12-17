import { reportStreams } from "../report-paired-streams.mjs";

const [build, placement, layout, size, phase] = process.argv.slice(2);
const selected = phase !== undefined;
const directory = `${build}/results/${placement}/${layout}/${size}`;
reportStreams(selected ? `${directory}/phase-${phase}` : directory, {
  build,
  input: `${build}/pcm/${size}-${layout}.pcm`,
  sizes: [Number(size)],
  outputAlias: placement === "first-input" ? placement : null,
  bufferPhase: selected ? Number(phase) : 0,
  engines: selected ? ["v8"] : undefined,
  baselines: selected ? ["plain", "control"] : ["plain", "control", "vector"],
  candidates: selected ? ["selected"] : ["resume", "resume-mixed"],
  profiles: selected ? ["plain", "control", "selected"] : ["plain", "control", "vector", "resume", "resume-mixed"],
  kernels: ["bitmapDifference", "pcmMix", "pcmResidual", "bitmapUnion"],
});
