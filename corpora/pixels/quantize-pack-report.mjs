import { reportStreams } from "../report-paired-streams.mjs";

const [build, fixture, phase] = process.argv.slice(2);
const signed = process.env.AS_SIMD_QUANTIZE_PACK_SIGNED === "1";
const candidates = signed ? ["bits", "relaxed", "int-clamp"] : ["bits", "relaxed"];
reportStreams(`${build}/${fixture}/phase-${phase}`, {
  baselines: ["plain", "control", "hand"],
  candidates,
  kernels: signed ? ["signedImageBytes", "audioPCM8", "audioPCM16"] : ["imageBytes", "normalizedBytes", "depthU16"],
  profiles: ["plain", "control", "hand", ...candidates],
  build,
  input: `${build}/${fixture}.bin`,
  bufferPhase: Number(phase),
});
