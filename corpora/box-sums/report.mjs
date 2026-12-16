import { reportStreams } from "../report-paired-streams.mjs";

const [dir, build, phase = "0"] = process.argv.slice(2);
const baselines = ["plain", "hand"];
const candidates = ["1", "2", "4", "4-index"];
reportStreams(dir, {
  baselines,
  candidates,
  kernels: ["blur4x4", "sumBytes4x5", "sumHalfwords4x7", "sumWords4x3"],
  profiles: [...baselines, ...candidates],
  build,
  inputSpans: 4,
  bufferPhase: Number(phase),
});
