import { reportStreams } from "../report-paired-streams.mjs";

const [build, fixture] = process.argv.slice(2);
const baselines = ["plain", "control", "hand"];
const candidates = process.env.AS_SIMD_CAPPED_GRID === "1" ? ["cap-bits", "cap-mul"] : ["shift", "mul"];
reportStreams(`${build}/${fixture}`, {
  build,
  input: `${build}/${fixture}.bin`,
  baselines, candidates, profiles: [...baselines, ...candidates],
  sizes: (process.env.AS_SIMD_PAIRED_SIZES ?? "65536 1048576").split(" ").map(Number),
  kernels: ["fp4Encode", "e2m3Encode", "e3m2Encode", "e4m3Encode", "e5m2Encode", "fp16Encode"],
});
