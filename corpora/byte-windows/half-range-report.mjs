import { reportStreams } from "../report-paired-streams.mjs";

const [build, fixture, phase] = process.argv.slice(2);
const bands = process.env.AS_SIMD_HALF_RANGE_BANDS === "1";
const baselines = bands ? ["plain", "control", "sample", "hand"] : ["plain", "control", "hand"];
const candidates = bands ? ["band16", "band64"] : ["tile", "sample"];
reportStreams(`${build}/${fixture}/phase-${phase}`, {
  baselines,
  candidates,
  kernels: ["minimum", "maximum", "parity", "minimum5", "maximum7", "signedMaximum7"],
  profiles: [...baselines, ...candidates],
  build,
  input: `${build}/${fixture}.bin`,
  bufferPhase: Number(phase),
  ...(process.env.AS_SIMD_PAIRED_SIZES ? { sizes: process.env.AS_SIMD_PAIRED_SIZES.split(/\s+/).map(Number) } : {}),
});
