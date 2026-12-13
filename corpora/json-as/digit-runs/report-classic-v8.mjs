import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [dir] = process.argv.slice(2);
const root = process.env.AS_SIMD_CLASSIC_DIR ?? "build/json-classic";
const page = process.env.AS_SIMD_CLASSIC_DIGIT_VARIANT === "page-once";
const digest = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const median = samples => {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(value => Number.isFinite(value) && value > 0));
  return samples.toSorted((a, b) => a - b)[4];
};
for (const fixture of ["canada.min", "canada.pretty", "poet.min", "twitter.min"]) {
  const name = fixture.split(".")[0];
  const input = join(root, "upstream/assembly/__benches__/payloads", fixture + ".json");
  const hash = digest(input);
  const size = readFileSync(input).length;
  for (const prior of ["native", page ? "hybrid" : "classic-v8"]) {
    const base = digest(prior === "hybrid" ? join(root, "digit-runs", name + ".wasm") :
      join(root, "models", `${name}-${prior}.wasm`));
    const candidate = digest(join(root, page ? "digit-runs-page-once" : "digit-runs", name + ".wasm"));
    const rows = ["forward", "reverse"].map(order => readFileSync(join(dir, `${fixture}-${prior}-${order}.jsonl`), "utf8")
      .trim().split("\n").map(JSON.parse));
    for (const phase of ["parse", "serialize", "validate"]) {
      let calls;
      const byOrder = rows.map((set, i) => {
        assert.equal(set.length, 3);
        const row = set.find(value => value.phase === phase);
        assert.equal(row.arch, "arm64");
        assert.equal(row.engine, "V8");
        assert.equal(row.inputSha256, hash);
        assert.deepEqual(row.moduleSha256, i ? [candidate, base] : [base, candidate]);
        calls ??= row.calls;
        assert.equal(row.calls, calls);
        return [i, 1 - i].map(index => median(row.samples.map(x => x[index])));
      });
      const [baseline, rate] = [0, 1].map(i => size * calls * 1000 /
        (1048576 * Math.sqrt(byOrder[0][i] * byOrder[1][i])));
      console.log(JSON.stringify({ fixture, prior, phase, baseline, rate, speedup: rate / baseline }));
    }
  }
}
