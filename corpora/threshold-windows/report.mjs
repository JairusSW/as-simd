import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { reportStreams } from "../report-paired-streams.mjs";

const dir = process.argv[2];
const engines = ["v8", "jsc"].filter(engine =>
  existsSync(`${dir}/${engine}-65536-plain-auto-forward.jsonl`),
);
if (existsSync(`${dir}/wago-65536-forward.jsonl`)) engines.push("wago");
assert.ok(engines.length, `no threshold-window captures in ${dir}`);
reportStreams(dir, {
  engines,
  baselines: ["plain", "polyfill", "control"],
  candidates: ["auto"],
  kernels: ["brightEdges", "shadowMask", "signedSignal", "lowResidual"],
  profiles: ["plain", "polyfill", "control", "auto"],
});
