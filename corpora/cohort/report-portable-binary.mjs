import { reportStreams } from "../report-paired-streams.mjs";

const [results, build = "build/portable-binary-maps", phase = "0"] = process.argv.slice(2);
const baselines = ["plain", "control"];
const candidates = ["word", "tile", "forward", "end"];
reportStreams(results, {
  baselines, candidates, profiles: [...baselines, ...candidates],
  kernels: ["bitmapDifference", "lumaBlend", "pcmMix", "pcmResidual", "raidParity"],
  build, bufferPhase: Number(phase),
});
