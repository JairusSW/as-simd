import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [payload = "build/twitter.min.json", root = "build/current-cohort"] = process.argv.slice(2);
const archive = "corpora/cohort/results";
const engines = ["v8", "jsc", "wago"];
const cases = [
  ...[0, 1].flatMap(phase => engines.map(engine => ({
    arch: "arm64", phase, engine, receipts: join(archive, "shipping", "arm64", `phase-${phase}`),
  }))),
  ...engines.map(engine => ({
    arch: "x64", engine,
    receipts: join(archive, "deployment", engine === "wago" ? "ryzen-wago-current" : "a4da7f94", "x64"),
  })),
];

function records(text) {
  return text.trim().split("\n").map(line => {
    const { commit, ...record } = JSON.parse(line);
    return record;
  });
}

for (const { arch, phase, engine, receipts } of cases) {
  const env = { ...process.env, AS_SIMD_COHORT_DIR: join(root, arch), AS_SIMD_COHORT_SWAR: "0" };
  delete env.AS_SIMD_BUFFER_PHASE;
  if (phase !== undefined) env.AS_SIMD_BUFFER_PHASE = String(phase);
  const printed = execFileSync(process.execPath, ["corpora/cohort/report.mjs", arch, payload, receipts, engine], {
    env, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"],
  });
  const actual = records(printed);
  const saved = records(readFileSync(join(receipts, `${engine}-summary.jsonl`), "utf8"));
  assert.deepEqual(actual, saved, `${arch}/${engine} archived summary`);
  for (const { size, summary } of actual) {
    const layout = phase === undefined ? "" : `, phase ${phase}`;
    console.log(`${arch}/${engine}${layout}, ${size / 1024} KiB: ` +
      `${summary.vsPlain.toFixed(2)}× plain SIMD, ${summary.vsHand.toFixed(2)}× handwritten SIMD`);
  }
}
