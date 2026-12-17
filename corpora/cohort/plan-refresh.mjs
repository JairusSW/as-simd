import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [modules, payload, ...captures] = process.argv.slice(2);
assert.ok(modules && payload && captures.length,
  "usage: plan-refresh.mjs BUILD_ROOT PAYLOAD CAPTURE_DIR [CAPTURE_DIR ...]");
const engines = ["v8", "jsc", "wago"];
const sizes = [65536, 1048576];
const architectures = new Map();
const groupKey = (track, phase, engine) => `${track}/${phase}/${engine}`;

// Pass captures newest first. Only complete, raw-sample-verified pairs
// with exact current Wasm hashes satisfy a deployment group.
for (const capture of captures) {
  const { arch, commit } = JSON.parse(readFileSync(join(capture, "manifest.json"), "utf8"));
  const { commit: buildCommit } = JSON.parse(readFileSync(join(modules, arch, "manifest.json"), "utf8"));
  if (!architectures.has(arch)) architectures.set(arch, { buildCommit, verified: new Map() });
  const { verified } = architectures.get(arch);
  const missing = ["summary.jsonl", "samples.tar.gz"].filter(file => !existsSync(join(capture, file)));
  if (missing.length) {
    console.error(`Skipping ${capture}: missing ${missing.join(", ")}`);
    continue;
  }
  const lines = execFileSync(process.execPath, [
    "corpora/cohort/verify-current.mjs", "--json", "--matching-runs", `--revision=${commit}`,
    `--capture=${capture}`, `--against=${modules}`, payload,
  ], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 }).trim().split("\n");
  const candidates = new Map();
  for (const line of lines) {
    const row = JSON.parse(line);
    assert.equal(row.buildCommit, buildCommit);
    if (row.status !== "verified") continue;
    const key = groupKey(row.track, row.phase, row.engine);
    if (!candidates.has(key)) candidates.set(key, new Map());
    candidates.get(key).set(row.size, row);
  }
  for (const [key, rows] of candidates)
    if (!verified.has(key) && sizes.every(size => rows.has(size)))
      verified.set(key, { capture, rows });
}

for (const [arch, { buildCommit, verified }] of architectures) {
  for (const [track, phase] of [["native", 0], ["native", 1], ["direct-swar", 0]]) {
    for (const engine of engines) {
      const reused = verified.get(groupKey(track, phase, engine));
      if (!reused) {
        console.log(JSON.stringify({ arch, buildCommit, engine, track, phase, status: "measure" }));
        continue;
      }
      const { capture, rows } = reused;
      const results = sizes.map(size => {
        const { summary, kernels } = rows.get(size);
        const native = track === "native";
        const ratios = kernels.map(kernel => ({
          name: kernel.name,
          vsStock: native ? kernel.vsPlain : kernel.swarVsPlain,
          vsHand: native ? kernel.vsHand : kernel.swarVsHand,
        }));
        assert.ok(ratios.every(({ vsStock, vsHand }) => vsStock > 0 && vsHand > 0));
        const belowTarget = ratios.filter(({ vsStock }) => vsStock < 1.5).map(({ name }) => name);
        const belowHand = ratios.filter(({ vsHand }) => vsHand < 1).map(({ name }) => name);
        return { size, summary, belowTarget, belowHand, ratios };
      });
      console.log(JSON.stringify({ arch, buildCommit, engine, track, phase, status: "reuse", capture, results }));
    }
  }
}
