import { reportStreams } from "../report-paired-streams.mjs";

const [build, fixture, phase = "0"] = process.argv.slice(2);
const adaptive = process.env.AS_SIMD_CHANNEL_ADAPTIVE === "1";
const baselines = adaptive ? ["plain", "control", "shipping"] : ["plain", "control"];
const candidates = adaptive ? ["channels-sample"] : ["channels", "channels16", "channels64"];
reportStreams(`${build}/${fixture}/phase-${phase}`, {
  baselines,
  candidates,
  profiles: [...baselines, ...candidates],
  kernels: ["rgbDilate", "rgbaErode", "rgbaDilate5", "stereoMin", "stereoPeak"],
  build,
  input: `${build}/${fixture}.bin`,
  bufferPhase: Number(phase),
});
