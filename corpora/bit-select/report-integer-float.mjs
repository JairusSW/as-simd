import { reportStreams } from "../report-paired-streams.mjs";

const [build, phase] = process.argv.slice(2);
reportStreams(`${build}/phase-${phase}`, {
  baselines: ["plain", "control", "hand"],
  candidates: ["auto"],
  kernels: process.env.AS_SIMD_Q15_CORPUS === "boost" ? ["makeupGain", "invertAndBoost", "sensorBoost", "invertSensor"]
    : process.env.AS_SIMD_Q15_CORPUS === "1" ? ["softFader", "nearestFader", "sensorBias"]
    : process.env.AS_SIMD_DYADIC_CORPUS === "1"
    ? ["dryWetMix", "sensorBias", "conservativeDepth"]
    : ["pcmMixGain", "pixelGain", "depthOffset"],
  profiles: ["plain", "control", "hand", "auto"],
  build,
  bufferPhase: Number(phase),
});
