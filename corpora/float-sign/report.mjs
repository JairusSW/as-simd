import { reportStreams } from "../report-paired-streams.mjs";

const experiment = process.env.AS_SIMD_FLOAT_SIGN_EXPERIMENT === "1";
const variants = ["gp-popcnt", "gp-extract", "gp8"];
const profiles = ["plain", "control", "hand", "simd", "gp", "mixed"];
const allBaselines = ["plain", "control", "hand", "simd", "gp"];
reportStreams(process.argv[2], {
  baselines: experiment ? process.env.AS_SIMD_PAIRED_BASELINES?.trim().split(/\s+/) ?? allBaselines : ["plain", "control", "hand"],
  wagoBaselines: experiment ? allBaselines : undefined,
  candidates: experiment ? variants : ["simd", "gp", "mixed"],
  kernels: ["energyPolarity32", "correlationPolarity32", "energyPolarity64", "separatePolarity32"],
  profiles: experiment ? [...profiles, ...variants] : profiles,
  build: process.argv[3],
  bufferPhase: Number(process.env.AS_SIMD_PAIRED_PHASE ?? 0),
});
