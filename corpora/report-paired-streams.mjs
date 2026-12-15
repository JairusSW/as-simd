import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

export function reportStreams(dir, { baselines, candidates, kernels, profiles, engines = ["v8", "jsc", "wago"] }) {
  const orders = ["forward", "reverse"];
  const read = (base) =>
    readFileSync(`${dir}/${base}.jsonl`, "utf8")
      .trim()
      .split("\n")
      .map(JSON.parse);
  function median(values) {
    assert.equal(values.length, 18);
    assert.ok(values.every((value) => Number.isFinite(value) && value > 0));
    const sorted = values.toSorted((a, b) => a - b);
    return (sorted[8] + sorted[9]) / 2;
  }

  console.log(
    "| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |",
  );
  console.log("|---|---:|---|---|---|---:|---:|---:|");
  for (const engine of engines) {
    for (const length of [65536, 1048576]) {
      const calls = 4194304 / length;
      const wago =
        engine === "wago"
          ? orders.map((order) => read(`wago-${length}-${order}`))
          : undefined;
      if (wago) {
        for (const records of wago) {
          assert.equal(records.length, profiles.length * kernels.length);
          assert.equal(
            new Set(records.map((row) => `${row.kernel}/${row.name}`)).size,
            records.length,
          );
        }
      }
      for (const candidate of candidates) {
        for (const baseline of baselines) {
          const runs =
            wago ??
            orders.map((order) =>
              read(`${engine}-${length}-${baseline}-${candidate}-${order}`),
            );
          for (const kernel of kernels) {
            const samples = runs.flatMap((records, index) => {
              if (wago) {
                const a = records.find(
                  (r) => r.kernel === kernel && r.name === baseline,
                );
                const b = records.find(
                  (r) => r.kernel === kernel && r.name === candidate,
                );
                for (const row of [a, b]) {
                  assert.equal(row.order, orders[index]);
                  assert.equal(row.bufferPhase, 0);
                  assert.equal(row.size, length);
                  assert.equal(row.calls, calls);
                  assert.equal(row.samplesNS.length, 9);
                }
                assert.equal(a.inputSha256, b.inputSha256);
                return a.samplesNS.map((ns, i) => [
                  ns / 1e6,
                  b.samplesNS[i] / 1e6,
                ]);
              }
              const row = records.find((r) => r.name === kernel);
              assert.equal(row.length, length);
              assert.equal(row.callsPerRound, calls);
              assert.equal(row.samples.length, 9);
              assert.deepEqual(row.bufferPhases, [0, 0]);
              return row.samples.map(([a, b]) => (index ? [b, a] : [a, b]));
            });
            const throughput = (i) =>
              median(samples.map((pair) => 4000 / pair[i])).toFixed(0);
            const speedup = median(samples.map(([a, b]) => a / b)).toFixed(2);
            console.log(
              `| ${engine} | ${length >> 10} | ${kernel} | ${candidate} | ${baseline} | ${throughput(0)} | ${throughput(1)} | ${speedup}× |`,
            );
          }
        }
      }
    }
  }
}
