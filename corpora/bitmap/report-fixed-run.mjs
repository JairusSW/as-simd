import { reportStreams } from "../report-paired-streams.mjs";

const [build, bytes, kernel, layout, phase, warmup = "32"] = process.argv.slice(2);
const size = Number(bytes);
reportStreams(`${build}/results/${bytes}/${kernel}/${layout}/${phase}`, {
  build,
  input: `${build}/input/${bytes}-${kernel}-${layout}.bin`,
  sizes: [size],
  jsRoundBytes: size,
  wagoRoundBytes: size,
  warmup: Number(warmup),
  outputAlias: "first-input",
  bufferPhase: Number(phase),
  baselines: ["plain", "control"],
  candidates: ["auto"],
  profiles: ["plain", "control", "auto"],
  kernels: ["pcmMagnitude", "lumaBrightness", "thresholdImage", "depthClamp", "pixelMask", "floatEnvelope"],
});
