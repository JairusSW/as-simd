import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [control, auto, input, directory, suite = "byte", size = "1048576"] = process.argv.slice(2);
if (!control || !auto || !input || !directory || !["byte", "chains", "feedback"].includes(suite))
  throw Error("usage: node report-wago-x64-selection.mjs CONTROL AUTO INPUT RESULTS [byte|chains|feedback] [length]");
const length = Number(size);
assert.ok(Number.isInteger(length) && length >= 65536 && length <= 1048576 && (length & (length - 1)) === 0);
const callsPerRound = 16 * 1048576 / length;
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const read = name => readFileSync(join(directory, name), "utf8").trim().split("\n").map(JSON.parse);
const names = suite === "byte" ? ["countedLuma", "byteLuma", "byteFloat"] :
  suite === "chains" ? ["pcmMixChain", "lumaMaskChain", "floatBlendChain"] :
  ["xorFeedback", "thresholdFeedback", "floatFeedback"];
for (const placement of ["separate", "alias"]) {
  const forward = read(`x64-${placement}-forward.jsonl`);
  const reverse = read(`x64-${placement}-reverse.jsonl`);
  assert.deepEqual(forward.map(row => row.name), names);
  assert.deepEqual(reverse.map(row => row.name), names);
  for (let i = 0; i < names.length; i++) {
    const a = forward[i], b = reverse[i];
    for (const row of [a, b]) {
      assert.equal(row.arch, "x64");
      assert.equal(row.goarch, "amd64");
      assert.equal(row.engine, "Wago");
      assert.equal(row.revision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
      assert.equal(row.length, length);
      assert.equal(row.placement, placement);
      assert.equal(row.callsPerRound, callsPerRound);
      assert.equal(row.inputSha256, hash(input));
      assert.equal(row.samples.length, 9);
    }
    assert.deepEqual(a.moduleSha256, [hash(control), hash(auto)]);
    assert.deepEqual(b.moduleSha256, [hash(auto), hash(control)]);
    const rate = (forwardColumn, reverseColumn) =>
      16000 / Math.sqrt(median(a.samples.map(sample => sample[forwardColumn])) *
        median(b.samples.map(sample => sample[reverseColumn])));
    const baseline = rate(0, 1), optimized = rate(1, 0);
    console.log(JSON.stringify({ suite, placement, name: names[i], baselineMiBs: Math.round(baseline),
      optimizedMiBs: Math.round(optimized), speedup: +(optimized / baseline).toFixed(3) }));
  }
}
