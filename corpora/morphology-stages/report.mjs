import { reportStreams } from "../report-paired-streams.mjs";

const packed = process.argv[3] === "packed";
reportStreams(process.argv[2], {
  baselines: ["plain", "control", "hand"],
  candidates: packed ? ["direct", "auto"] : ["auto"],
  kernels: ["openByte", "closePixelChannel", "openHeight", "closeDepth"],
  profiles: packed ? ["plain", "control", "hand", "direct", "auto"] : ["plain", "control", "hand", "auto"],
});
