import { reportStreams } from "../report-paired-streams.mjs";

const [build, phase] = process.argv.slice(2);
reportStreams(`${build}/results/phase-${phase}`, {
  build, bufferPhase: Number(phase),
  baselines: ["plain", "control"], candidates: ["auto"], profiles: ["plain", "control", "auto"],
  kernels: ["clipLuma", "clipSignedPixels", "limitPcm", "clipSensorLevels", "clipCameraChannels", "limitPcmChannels"],
});
