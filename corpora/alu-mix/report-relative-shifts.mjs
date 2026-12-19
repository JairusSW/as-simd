import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const source = hash(readFileSync("corpora/alu-mix/relative-shifts.ts"));
const results = process.argv[2] ?? "corpora/alu-mix/results/relative-shifts";
const geometric = (values) => Math.exp(values.reduce((sum, x) => sum + Math.log(x), 0) / values.length);
for (const [arch, runtimes] of [["arm64", ["node", "bun"]], ["x64", ["node"]]]) {
  for (const runtime of runtimes) for (const baseline of ["stock", "control"]) {
    const read = (order) => readFileSync(join(results, arch, `${runtime}-${order}.jsonl`), "utf8")
      .trim().split("\n").map(JSON.parse);
    const forward = read(`${baseline}-candidate`), reverse = read(`candidate-${baseline}`);
    assert.deepEqual(forward.map((row) => row.size), [65536, 1048576]);
    assert.deepEqual(reverse.map((row) => row.size), [65536, 1048576]);
    for (let i = 0; i < forward.length; i++) {
      const a = forward[i], b = reverse[i];
      assert.equal(a.cpu, b.cpu);
      assert.equal(a.engine, b.engine);
      assert.equal(a.sourceSha256, source);
      assert.equal(b.sourceSha256, source);
      assert.deepEqual(a.moduleSha256, [...b.moduleSha256].reverse());
      const engine = runtime === "node" ? "v8" : "jsc";
      for (const [index, profile] of [baseline, "candidate"].entries()) {
        const module = `build/relative-shifts/${arch}/${engine}/${profile}.wasm`;
        if (existsSync(module)) assert.equal(a.moduleSha256[index], hash(readFileSync(module)));
      }
      assert.equal(a.callsPerRound, b.callsPerRound);
      assert.equal(a.samples.length, 9);
      assert.equal(b.samples.length, 9);
      const ratios = [...a.samples.map(([control, candidate]) => control / candidate),
        ...b.samples.map(([candidate, control]) => control / candidate)];
      const bytes = a.size * a.callsPerRound;
      const rate = (milliseconds) => bytes / 1048576 / (milliseconds / 1000);
      const before = [...a.samples.map(([control]) => rate(control)),
        ...b.samples.map(([, control]) => rate(control))];
      const after = [...a.samples.map(([, candidate]) => rate(candidate)),
        ...b.samples.map(([candidate]) => rate(candidate))];
      console.log(`${arch} ${runtime} ${baseline} ${a.size}: ${Math.round(geometric(before))} -> ${Math.round(geometric(after))} MiB/s, ${geometric(ratios).toFixed(3)}x`);
    }
  }
}
