import { reportStreams } from "../report-paired-streams.mjs";

const [results, build] = process.argv.slice(2);
const baselines = ["plain", "control", "hand"];
const candidates = ["mixed", "gp"];
reportStreams(results, {
  baselines, candidates, profiles: [...baselines, ...candidates],
  kernels: ["configurableHash", "shiftedFingerprint"],
  build, byteThreshold: 19,
});
