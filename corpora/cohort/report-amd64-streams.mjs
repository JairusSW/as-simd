import { reportStreams } from "../report-paired-streams.mjs";

const [results, build = "build/amd64-streams", phase = "0"] = process.argv.slice(2);
const baselines = ["plain", "control"];
const fpCandidates = process.env.AS_SIMD_PORTABLE_FP_CAPTURE === "1"
  ? ["typed4", "staged4", "serial4", "words4"] : ["typed2", "typed4", "staged4", "staged8", "words4"];
const candidates = process.env.AS_SIMD_PORTABLE_UNARY_CAPTURE === "1"
  ? ["prefix4", "ordered4", "serial4", "serial8"] : fpCandidates;
reportStreams(results, {
  baselines,
  candidates,
  profiles: [...baselines, ...candidates],
  kernels: ["audioDifference", "audioMix", "lumaBrightness", "pcmMagnitude", "thresholdImage", "vectorBias", "vectorGain"],
  build,
  bufferPhase: Number(phase),
});
