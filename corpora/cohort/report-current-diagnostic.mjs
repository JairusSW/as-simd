import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2] ?? "build";
const fixture = join(root, "twitter.min.json");
const cohort = join(root, "current-cohort");
for (const name of ["plain", "hand", "portable", "polyfill", "swar-portable"])
  assert.deepEqual(readFileSync(join(cohort, "portable-arm64", `${name}.wasm`)),
    readFileSync(join(cohort, "portable-x64", `${name}.wasm`)), `${name} must be portable`);

function report(arch, engine, mode, results, alternatives = false) {
  const portable = mode === "portable" || alternatives;
  const moduleRoot = join(cohort, portable ? `portable-${arch}` : arch);
  const env = { ...process.env, AS_SIMD_COHORT_DIR: moduleRoot,
    AS_SIMD_COHORT_ROUND_BYTES: "8388608", AS_SIMD_BUFFER_PHASE: "0",
    AS_SIMD_COHORT_PORTABLE: portable ? "1" : "0",
    AS_SIMD_COHORT_SWAR: alternatives ? "0" : "1",
    AS_SIMD_COHORT_DIRECT_SWAR: alternatives ? "0" : "1" };
  if (alternatives) env.AS_SIMD_COHORT_ALTERNATIVES = "factor1,factor2,factor8";
  else {
    if (engine !== "wago") env.AS_SIMD_COHORT_SWAR_ROUND_BYTES = "1048576";
    delete env.AS_SIMD_COHORT_ALTERNATIVES;
  }
  if (alternatives || engine === "wago") delete env.AS_SIMD_COHORT_SWAR_ROUND_BYTES;
  const output = execFileSync(process.execPath,
    ["corpora/cohort/report.mjs", arch, fixture, join(cohort, "diagnostic", results), engine, "1048576"],
    { env, encoding: "utf8" });
  return JSON.parse(output);
}

for (const arch of ["arm64", "x64"]) for (const mode of ["tuned", "portable"])
  for (const engine of ["v8", "jsc", "wago"]) {
  const result = `${arch}-${mode}${engine === "v8" ? "" : `-${engine}`}`;
  const data = report(arch, engine, mode, result);
  console.log(JSON.stringify({ arch, engine, mode, vsPlain: data.summary.vsPlain,
    swarVsPlain: data.summary.swarVsPlain,
    worstSwar: data.kernels.toSorted((a, b) => a.swarVsPlain - b.swarVsPlain).slice(0, 3)
      .map(({ name, swarVsPlain }) => ({ name, swarVsPlain })) }));
}

const geo = values => Math.exp(values.reduce((sum, value) => sum + Math.log(value), 0) / values.length);
for (const [arch, engine, result] of [
  ["arm64", "v8", "arm64-unroll"], ["arm64", "jsc", "arm64-unroll-jsc"],
  ["arm64", "wago", "arm64-unroll-wago"], ["x64", "v8", "x64-unroll"],
]) {
  const data = report(arch, engine, "portable", result, true);
  const factors = Object.fromEntries([1, 2, 8].map(factor => {
    const key = `factor${factor}`;
    return [key, geo(data.kernels.map(kernel => kernel.alternatives[key].vsAutomatic))];
  }));
  console.log(JSON.stringify({ arch, engine, mode: "portable unroll", factors,
    vectorGain: Object.fromEntries([1, 2, 8].map(factor => {
      const key = `factor${factor}`;
      return [key, data.kernels.find(row => row.name === "vectorGain").alternatives[key].vsAutomatic];
    })) }));
}
