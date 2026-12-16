import { reportStreams } from "../report-paired-streams.mjs";

const [build, phase] = process.argv.slice(2);
reportStreams(`${build}/phase-${phase}`, {
  baselines: ["plain", "control", "hand"],
  candidates: ["half-up", "ceil"],
  kernels: ["dryWetMix", "lumaBlendQuarter", "centerChannel", "exposureMean"],
  profiles: ["plain", "control", "hand", "half-up", "ceil"],
  build,
  bufferPhase: Number(phase),
});
