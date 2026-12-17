import { reportStreams } from "../report-paired-streams.mjs";

const [dir, build, phase = "0", mode] = process.argv.slice(2);
const portable = mode === "portable";
const baselines = portable ? ["plain", "native", "polyfill", "prior"] : ["plain", "hand"];
const wide = mode === "wide";
const weighted = mode === "weighted";
const separable = portable || mode === "separable";
const candidates = weighted || separable ? ["auto"] : wide ? ["auto", "1", "2"] : ["1", "2", "4", "4-index"];
reportStreams(dir, {
  baselines,
  candidates,
  kernels: separable ? ["smoothHalfwords4x5", "gradientHalfwords4x5", "tentWords4x5"] :
    weighted ? ["edgeHalfwords4x9", "weightedEdgeHalfwords4x9", "weightedEdgeWords4x5"] :
    wide ? ["sumBytes4x17", "sumHalfwords4x13", "sumWords4x17"] :
    ["blur4x4", "sumBytes4x5", "sumHalfwords4x7", "sumWords4x3"],
  profiles: [...baselines, ...candidates],
  build,
  inputSpans: 4,
  inputHalo: weighted || separable ? 32 : wide ? 64 : undefined,
  bufferPhase: Number(phase),
});
