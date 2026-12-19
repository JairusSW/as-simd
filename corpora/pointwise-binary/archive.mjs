import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = "build/pointwise-binary";
const output = "corpora/pointwise-binary/results/word-map-selection";
execFileSync(process.execPath, ["corpora/pointwise-binary/report.mjs"], { stdio: "pipe" });
mkdirSync(output, { recursive: true });
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const modules = {};
for (const profile of ["plain", "control", "word", "tile", "auto"])
  modules[profile] = hash(`${root}/${profile}.wasm`);
for (const arch of ["arm64", "x64"]) for (const engine of ["v8", "jsc", "wago"])
  for (const profile of ["control", "auto", "word"])
    modules[`${arch}-${engine}-${profile}`] = hash(`${root}/targets/${arch}-${engine}-${profile}.wasm`);
for (const engine of ["v8", "jsc"]) {
  modules[`cohort-arm64-control-${engine}`] = hash(`build/cohort-pointwise/arm64/control-${engine}.wasm`);
  modules[`cohort-arm64-auto-${engine}`] = hash(`build/cohort-pointwise/arm64/swar-${engine}.wasm`);
}
execFileSync("tar", ["-czf", `${output}/samples.tar.gz`, "-C", resolve(root),
  "changed.json", "summary.json", "results", "ryzen/results", "results-arm-tuned", "results-x64-tuned",
  "-C", resolve("build/cohort-pointwise/arm64"), "paired"]);
writeFileSync(`${output}/manifest.json`, JSON.stringify({
  commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  asc: execFileSync("node_modules/.bin/asc", ["--version"], { encoding: "utf8" }).trim(),
  wagoRevision: "227dfd64ddb3760ae8547eb69a27da38c6cd8676",
  inputSha256: hash("build/twitter.min.json"), sourceSha256: hash("corpora/pointwise-binary/index.ts"),
  modules, samplesSha256: hash(`${output}/samples.tar.gz`),
}, null, 2) + "\n");
