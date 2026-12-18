import { reportStreams } from "../report-paired-streams.mjs";

const [results, build, phase = "0"] = process.argv.slice(2);
const baselines = ["plain", "control", "hand"];
const sparse = process.env.AS_SIMD_FIR_SPARSE_CAPTURE === "1";
const portable = process.env.AS_SIMD_FIR_PORTABLE_CAPTURE === "1" || process.env.AS_SIMD_FIR_WEIGHTS_CAPTURE === "1";
const inPlace = process.env.AS_SIMD_FIR_IN_PLACE_CAPTURE === "1";
const denseKernels = ["smoothPcm", "slopePcm", "channelFir"];
const sparseKernels = ["sparseEchoPcm", "dilatedChannels"];
const candidates = sparse || portable || inPlace ? ["roll2", "roll4"] :
  process.env.AS_SIMD_FIR_DOT_CAPTURE === "1" ? ["zip2", "zip4", "split2", "split4"] : ["auto", "roll2", "roll4"];
reportStreams(results, {
  baselines,
  candidates,
  kernels: inPlace ? ["channelFir", "dilatedChannels"] :
    portable ? [...denseKernels, ...sparseKernels] : sparse ? sparseKernels : denseKernels,
  profiles: [...baselines, ...candidates],
  build,
  bufferPhase: Number(phase),
  outputAlias: inPlace ? process.env.AS_SIMD_OUTPUT_ALIAS ?? null : undefined,
});
