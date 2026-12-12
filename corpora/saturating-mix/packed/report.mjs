import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const [arch, input, results, prefix = "", runWago] = process.argv.slice(2);
const modes = ["plain", "mask", "subtract", "predicted", "auto", "branch"];
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const hashes = (engine, mode) =>
  hash(readFileSync(join("build/packed-saturation", arch + "-" + engine, mode + ".wasm")));
const read = name => {
  const file = join(results, prefix + name + ".jsonl");
  const bytes = existsSync(file) ? readFileSync(file) : gunzipSync(readFileSync(file + ".gz"));
  return bytes.toString().trim().split("\n").map(JSON.parse);
};
const paired = (a, b) => Math.sqrt(a * b).toFixed(2);
const orders = ["forward", "reverse"];
function median(samples) {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(value => Number.isFinite(value) && value > 0));
  return samples.slice().sort((a, b) => a - b)[4];
}
for (const stem of ["tone", "loud"]) {
  const inputHash = hash(readFileSync(join(input, stem + ".pcm")));
  for (const [engine, profile] of [["node", "v8"], ["bun", "jsc"]]) {
    for (const mode of modes) {
      const [a, b] = orders.map(order => read(`${engine}-${mode}-${stem}-${order}`));
      for (const forward of a) {
        const reverse = b.find(row => row.name === forward.name);
        for (const [i, row] of [forward, reverse].entries()) {
          assert.ok(row);
          assert.equal(row.inputSha256, inputHash);
          assert.equal(row.length, 65536);
          const files = [hashes(profile, "control"), hashes(profile, mode)];
          assert.deepEqual(row.moduleSha256, i ? files.reverse() : files);
          assert.equal(row.median, median(row.samples.map(([x, y]) => x / y)));
        }
        const rate = (r, i) => 1000 * r.length * r.callsPerRound / 1048576 / median(r.samples.map(x => x[i]));
        console.log(engine, stem, forward.name, mode, paired(rate(forward, 0), rate(reverse, 1)),
          paired(rate(forward, 1), rate(reverse, 0)));
      }
    }
  }
  if (runWago !== "wago") continue;
  const [a, b] = orders.map(order => read(`wago-${stem}-${order}`));
  for (const forward of a) {
    const reverse = b.find(row => row.kernel === forward.kernel && row.name === forward.name);
    for (const [i, row] of [forward, reverse].entries()) {
      assert.ok(row);
      assert.equal(row.order, orders[i]);
      assert.equal(row.inputSha256, inputHash);
      assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
      assert.equal(row.sha256, hashes("wago", row.name));
      assert.equal(row.medianNS, median(row.samplesNS));
    }
    const rate = row => 1e9 * row.size * row.calls / 1048576 / row.medianNS;
    console.log("wago", stem, forward.kernel, forward.name, paired(rate(forward), rate(reverse)));
  }
}
