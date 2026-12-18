import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const [arch, destination] = process.argv.slice(2);
assert.ok((arch === "arm64" || arch === "x64") && destination,
  "usage: node archive-sweeps.mjs arm64|x64 DESTINATION");
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const modules = {};
let inputSha256;
for (const mode of ["pixel", "word-swaps"]) {
  for (const engine of ["v8", "jsc"]) {
    const root = `build/${mode}-permutations/${arch}/${engine}`;
    const key = `${mode}-${engine}`;
    modules[key] = Object.fromEntries(["plain", "previous", "control", "auto"].map(profile =>
      [profile, sha256(readFileSync(`${root}/${profile}.wasm`))]));
    for (const [label, baseline] of [["final", "control"], ["prior", "previous"]]) {
      for (const order of ["forward", "reverse"]) {
        const rows = readFileSync(`build/permutation-${label}/${arch}/${key}-${order}.jsonl`, "utf8")
          .trim().split("\n").map(JSON.parse);
        assert.equal(rows.length, mode === "pixel" ? 24 : 28);
        const pair = order === "forward" ? [baseline, "auto"] : ["auto", baseline];
        for (const row of rows) {
          assert.deepEqual(row.moduleSha256, pair.map(profile => modules[key][profile]), `${key}/${row.name}`);
          inputSha256 ??= row.inputSha256;
          assert.equal(row.inputSha256, inputSha256);
        }
      }
    }
  }
}
mkdirSync(destination, { recursive: true });
const manifest = {
  arch,
  commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  previousCommit: execFileSync("git", ["rev-parse", "f2f79e19"], { encoding: "utf8" }).trim(),
  asc: execFileSync("node_modules/.bin/asc", ["--version"], { encoding: "utf8" }).trim(),
  inputSha256,
  modules,
};
writeFileSync(`${destination}/manifest.json`, JSON.stringify(manifest, null, 2) + "\n");
for (const label of ["final", "prior"])
  execFileSync("tar", ["-czf", `${destination}/samples-${label}.tar.gz`, "-C", `build/permutation-${label}/${arch}`, "."]);
