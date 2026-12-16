import { reportStreams } from "../report-paired-streams.mjs";

const [build, fixture, phase] = process.argv.slice(2);
reportStreams(`${build}/${fixture}/phase-${phase}`, {
  baselines: ["plain", "control", "hand"],
  candidates: ["tile", "sample"],
  kernels: ["minimum", "maximum", "parity", "minimum5", "maximum7", "signedMaximum7"],
  profiles: ["plain", "control", "tile", "sample", "hand"],
  build,
  input: `${build}/${fixture}.bin`,
  bufferPhase: Number(phase),
});
