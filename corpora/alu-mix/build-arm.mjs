import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const root = "build/corpora/mix-attribution";
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !key.startsWith("AS_SIMD_") && key !== "WAGO_PLUGINS"));
for (const line of readFileSync(root + "/modules.jsonl", "utf8").trim().split("\n")) {
  const row = JSON.parse(line);
  if (row.off === row.default) continue;
  const dir = root + "/" + row.name;
  const file = mode => dir + "/" + mode + ".wasm";
  const compile = (mode, settings) => execFileSync("node_modules/.bin/asc", [
    dir + "/entry.ts", "--config", "none", "--enable", "simd", "-O3",
    "--transform", "./transform", "-o", file(mode),
  ], { env: { ...env, ...settings } });
  for (const [mode, settings] of [
    ["arm-off", { AS_SIMD_MIXED_LANES: "0" }],
    ["arm-mixed", { AS_SIMD_ARM_SCHEDULE: "mixed" }],
    ["arm-gp", { AS_SIMD_ARM_SCHEDULE: "gp" }],
  ]) {
    compile(mode, { AS_SIMD_TARGET: "arm64", ...settings });
  }
  compile("arm-auto", { AS_SIMD_TARGET: "arm64" });
  const selected = row.name === "fourFinalizers" ? "arm-gp" : "arm-mixed";
  assert.deepEqual(readFileSync(file("arm-auto")), readFileSync(file(selected)), row.name + " arm64");
  compile("portable", {});
  assert.deepEqual(readFileSync(file("portable")), readFileSync(file("arm-mixed")), row.name + " portable");
  for (const [arm, x64] of [["arm-off", "off"], ["arm-mixed", "default"]])
    assert.deepEqual(readFileSync(file(arm)), readFileSync(file(x64)), row.name + " " + arm);
  if (row.name === "finalize64") {
    for (const [rule, mode] of [["0", "arm-mixed"], ["1", "arm-gp"]]) {
      const jsc = "jsc-" + rule;
      compile(jsc, { AS_SIMD_TARGET: "x64", AS_SIMD_ENGINE: "jsc", AS_SIMD_JSC_MUL_PAIR: rule });
      assert.deepEqual(readFileSync(file(jsc)), readFileSync(file(mode)), "JSC finalizer schedule");
    }
  }
  for (const check of ["corpora/check.mjs", "corpora/alu-mix/check-stores.mjs"])
    execFileSync(process.execPath, [check, ...["arm-off", "arm-mixed", "arm-gp"].map(file)]);
}
