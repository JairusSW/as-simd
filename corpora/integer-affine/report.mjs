import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const directory = process.argv[2];
assert.ok(directory, "pass a directory containing run.sh measurements");
const rows = (file) =>
  readFileSync(`${directory}/${file}.jsonl`, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
const median = (values) => {
  assert.ok(values.every((value) => Number.isFinite(value) && value > 0));
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >>> 1;
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
};
const orders = ["forward", "reverse"];
const pairs = [
  "plain:native",
  "native-control:native",
  "hand:native",
  "plain:word",
  "polyfill:word",
  "word-control:word",
  "word-hand:word",
];
const kernels = ["pcgAdvance", "lcgAdvance", "encoderPhase", "channelPhase"];
console.log(
  "| Engine | KiB | Kernel | Baseline | Candidate | Baseline MiB/s | Candidate MiB/s | Speedup |",
);
console.log("|---|---:|---|---|---|---:|---:|---:|");
for (const engine of ["v8", "jsc", "wago"]) {
  for (const size of [65536, 1048576]) {
    const wago =
      engine === "wago"
        ? orders.map((order) => rows(`wago-${size}-${order}`))
        : undefined;
    for (const kernel of kernels) {
      for (const pair of pairs) {
        const [baseline, candidate] = pair.split(":");
        const samples = orders.flatMap((order, index) => {
          if (wago) {
            const [a, b] = [baseline, candidate].map((profile) =>
              wago[index].find(
                (row) => row.kernel === kernel && row.name === profile,
              ),
            );
            assert.equal(a.calls, b.calls);
            assert.equal(a.inputSha256, b.inputSha256);
            return a.samplesNS.map((ns, i) => [
              ns / 1e6,
              b.samplesNS[i] / 1e6,
              a.calls,
            ]);
          }
          const row = rows(
            `${engine}-${size}-${baseline}-${candidate}-${order}`,
          ).find((row) => row.name === kernel);
          assert.equal(row.length, size);
          return row.samples.map(([a, b]) =>
            index === 0 ? [a, b, row.callsPerRound] : [b, a, row.callsPerRound],
          );
        });
        const throughput = (elapsed, calls) =>
          (1000 * size * calls) / (1048576 * elapsed);
        const base = median(
          samples.map(([a, , calls]) => throughput(a, calls)),
        );
        const next = median(
          samples.map(([, b, calls]) => throughput(b, calls)),
        );
        const ratio = median(samples.map(([a, b]) => a / b));
        console.log(
          `| ${engine} | ${size >> 10} | ${kernel} | ${baseline} | ${candidate} | ${base.toFixed(0)} | ${next.toFixed(0)} | ${ratio.toFixed(2)}× |`,
        );
      }
    }
  }
}
