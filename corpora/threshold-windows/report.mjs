import { existsSync } from "node:fs";
import { reportStreams } from "../report-paired-streams.mjs";

const dir = process.argv[2];
const engines = ["v8", "jsc"];
if (existsSync(`${dir}/wago-65536-forward.jsonl`)) engines.push("wago");
reportStreams(dir, {
  engines,
  baselines: ["plain", "polyfill", "control"],
  candidates: ["auto"],
  kernels: ["brightEdges", "shadowMask", "signedSignal", "lowResidual"],
  profiles: ["plain", "polyfill", "control", "auto"],
});
