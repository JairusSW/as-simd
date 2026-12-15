import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [dir] = process.argv.slice(2);
const profiles = ["plain", "hand", "control", "width32", "width64"];
const kernels = [
  "pcmMix",
  "pcmResidual",
  "pcmMagnitude",
  "lumaBlend",
  "morphologyHorizontalMax",
  "bitmapDifference",
  "raidParity",
];

function median(samples) {
  const sorted = samples.toSorted((a, b) => a - b);
  return (sorted[8] + sorted[9]) / 2;
}

const firstRun = readFileSync(`${dir}/wago-0-65536-forward.jsonl`, "utf8")
  .trim()
  .split("\n")
  .map(JSON.parse);
for (const profile of ["span", "span-memory", "span-memory256"]) {
  if (firstRun.some((row) => row.name === profile)) profiles.push(profile);
}
const compareSpan = profiles.includes("span-memory");
console.log(
  "| Phase | KiB | Kernel | Profile | MiB/s | vs stock | vs transform | vs handwritten |" +
    (compareSpan ? " vs span |" : ""),
);
console.log("|---:|---:|---|---|---:|---:|---:|---:|" + (compareSpan ? "---:|" : ""));
for (const phase of [0, 1]) {
  for (const size of [65536, 1048576]) {
    const runs = ["forward", "reverse"].map((order) => {
      const rows = readFileSync(
        `${dir}/wago-${phase}-${size}-${order}.jsonl`,
        "utf8",
      )
        .trim()
        .split("\n")
        .map(JSON.parse);
      assert.equal(rows.length, profiles.length * kernels.length);
      for (const row of rows) {
        assert.equal(row.order, order);
        assert.equal(row.bufferPhase, phase);
        assert.equal(row.size, size);
        assert.equal(row.calls, 4194304 / size);
        assert.equal(row.samplesNS.length, 9);
        assert.ok(row.samplesNS.every((value) => value > 0));
        assert.equal(row.inputSha256, rows[0].inputSha256);
        assert.equal(row.wagoRevision, rows[0].wagoRevision);
      }
      return rows;
    });
    for (const kernel of kernels) {
      const samples = (profile) =>
        runs.flatMap((run) => {
          const row = run.find(
            (row) => row.name === profile && row.kernel === kernel,
          );
          assert.ok(row);
          return row.samplesNS;
        });
      const [plain, hand, control] = profiles.slice(0, 3).map(samples);
      const span = compareSpan && samples("span");
      for (const profile of profiles) {
        const native = samples(profile);
        const ratio = (baseline) =>
          median(native.map((ns, i) => baseline[i] / ns)).toFixed(2) + "×";
        const mibps = median(native.map((ns) => 4e9 / ns)).toFixed(0);
        console.log(
          `| ${phase} | ${size >> 10} | ${kernel} | ${profile} | ${mibps} | ${ratio(plain)} | ${ratio(control)} | ${ratio(hand)} |` +
            (span ? ` ${ratio(span)} |` : ""),
        );
      }
    }
  }
}
