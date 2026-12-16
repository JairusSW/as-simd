import { reportStreams } from "../report-paired-streams.mjs";

const [build, fixture] = process.argv.slice(2);
reportStreams(`${build}/${fixture}`, {
  build,
  input: `${build}/${fixture}.bin`,
  baselines: ["plain", "control", "hand"],
  candidates: ["shift", "mul"],
  profiles: ["plain", "control", "hand", "shift", "mul"],
  kernels: ["fp4Encode", "e2m3Encode", "e3m2Encode", "e4m3Encode", "e5m2Encode", "fp16Encode"],
});
