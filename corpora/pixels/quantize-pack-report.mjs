import { reportStreams } from "../report-paired-streams.mjs";

const [build, fixture, phase] = process.argv.slice(2);
reportStreams(`${build}/${fixture}/phase-${phase}`, {
  baselines: ["plain", "control", "hand"],
  candidates: ["bits", "relaxed"],
  kernels: ["imageBytes", "normalizedBytes", "depthU16"],
  profiles: ["plain", "control", "hand", "bits", "relaxed"],
  build,
  input: `${build}/${fixture}.bin`,
  bufferPhase: Number(phase),
});
