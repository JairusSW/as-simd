import { reportStreams } from "../report-paired-streams.mjs";

const [results, build, phase, overlap, ...engines] = process.argv.slice(2);
const baselines = ["plain", "control", "hand"];
reportStreams(results, {
  baselines,
  candidates: ["auto"],
  kernels: ["bitmapDifference", "lumaBlend", "pcmMix", "pcmResidual", "raidParity", "shiftedMask"],
  profiles: [...baselines, "auto"],
  build,
  bufferPhase: Number(phase),
  forwardOverlap: overlap ? Number(overlap) : undefined,
  ...(engines.length ? { engines } : {}),
});
