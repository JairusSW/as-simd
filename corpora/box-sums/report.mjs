import { reportStreams } from "../report-paired-streams.mjs";

const [dir, build, phase = "0", mode] = process.argv.slice(2);
const baselines = ["plain", "hand"];
const wide = mode === "wide";
const candidates = wide ? ["auto", "1", "2"] : ["1", "2", "4", "4-index"];
reportStreams(dir, {
  baselines,
  candidates,
  kernels: wide ? ["sumBytes4x17", "sumHalfwords4x13", "sumWords4x17"] :
    ["blur4x4", "sumBytes4x5", "sumHalfwords4x7", "sumWords4x3"],
  profiles: [...baselines, ...candidates],
  build,
  inputSpans: 4,
  inputHalo: wide ? 64 : undefined,
  bufferPhase: Number(phase),
});
