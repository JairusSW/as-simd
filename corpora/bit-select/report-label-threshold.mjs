import { reportStreams } from "../report-paired-streams.mjs";

const [build, phase] = process.argv.slice(2);
const options = {
  kernels: ["confidenceMask", "quieterSamples", "validField"],
  profiles: ["plain", "control", "hand", "auto", "polyfill", "swar-control", "swar"],
  build,
  bufferPhase: Number(phase),
};
reportStreams(`${build}/phase-${phase}`, {
  ...options,
  baselines: ["plain", "control", "hand"],
  candidates: ["auto"],
});
reportStreams(`${build}/phase-${phase}`, {
  ...options,
  baselines: ["plain", "polyfill", "swar-control"],
  candidates: ["swar"],
});
