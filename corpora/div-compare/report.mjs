import { reportStreams } from "../report-paired-streams.mjs";

const [results, build, phase = "0"] = process.argv.slice(2);
const baselines = ["plain", "control", "hand"];
reportStreams(results, {
  baselines,
  candidates: ["auto"],
  kernels: ["audioGate", "sensorGate", "distanceGate64"],
  profiles: [...baselines, "auto"],
  build,
  bufferPhase: Number(phase),
});
