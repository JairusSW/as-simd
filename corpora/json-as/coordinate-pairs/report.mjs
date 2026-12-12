import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [receipts, revision] = process.argv.slice(2);
assert.ok(receipts && revision);
const root = process.env.AS_SIMD_CLASSIC_DIR ?? "build/json-classic";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const median = (values) => {
  assert.equal(values.length, 9);
  assert.ok(values.every((value) => Number.isFinite(value) && value > 0));
  return values.toSorted((a, b) => a - b)[4];
};
for (const layout of ["min", "pretty"]) {
  const input = readFileSync(
    join(
      root,
      "upstream/assembly/__benches__/payloads",
      `canada.${layout}.json`,
    ),
  );
  const inputSha256 = digest(input);
  for (const engine of ["v8", "jsc", "wago"]) {
    for (const base of ["control", "native"])
      for (const candidate of ["lanes", "store"]) {
        const names = [base, candidate].map((mode) => `${engine}-${mode}`);
        const modules = names.map((profile) =>
          digest(
            readFileSync(
              join(root, "coordinate-pairs", `canada-${profile}.wasm`),
            ),
          ),
        );
        const files = ["forward", "reverse"].map((order) =>
          join(receipts, `${layout}-${engine}-${base}-${candidate}-${order}`),
        );
        if (
          engine === "wago" &&
          files.some(
            (file) =>
              existsSync(file + ".error") && !existsSync(file + ".jsonl"),
          )
        ) {
          console.error(
            `Wago could not measure Canada ${layout} ${base} vs ${candidate}. See the archived error.`,
          );
          continue;
        }
        let calls;
        const milliseconds = files.map((file, index) => {
          const rows = readFileSync(file + ".jsonl", "utf8")
            .trim()
            .split("\n")
            .map(JSON.parse)
            .filter((row) => row.phase === "parse");
          for (const row of rows) {
            calls ??= row.calls;
            assert.equal(row.calls, calls);
            assert.equal(row.arch, "arm64");
            assert.equal(row.inputSha256, inputSha256);
          }
          if (engine === "wago") {
            assert.equal(rows.length, 2);
            return names.map((name, i) => {
              const row = rows.find((item) => item.profile === name);
              assert.equal(row.model, "canada");
              assert.equal(row.order, index ? "reverse" : "forward");
              assert.equal(row.engine, "Wago");
              assert.equal(row.revision, revision);
              assert.equal(row.moduleSha256, modules[i]);
              assert.equal(row.medianNS, median(row.samplesNS));
              return row.medianNS / 1e6;
            });
          }
          assert.equal(rows.length, 1);
          const [row] = rows;
          assert.equal(row.engine, engine === "v8" ? "V8" : "JavaScriptCore");
          assert.deepEqual(
            row.moduleSha256,
            index ? modules.toReversed() : modules,
          );
          return [index, 1 - index].map((i) =>
            median(row.samples.map((sample) => sample[i])),
          );
        });
        const [baselineMiBps, candidateMiBps] = [0, 1].map(
          (i) =>
            (calls * input.length * 1000) /
            (1048576 * Math.sqrt(milliseconds[0][i] * milliseconds[1][i])),
        );
        console.log(
          JSON.stringify({
            engine,
            layout,
            base,
            candidate,
            baselineMiBps,
            candidateMiBps,
            orders: milliseconds.map(([a, b]) => a / b),
            speedup: candidateMiBps / baselineMiBps,
          }),
        );
      }
  }
}
