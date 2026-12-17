import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export function reportStreams(dir, { baselines, candidates, kernels, profiles, engines = ["v8", "jsc", "wago"],
  build, input = build && `${build}/input.bin`, inputSpans, inputHalo, bufferPhase = 0, forwardOverlap, outputAlias,
  sizes = [65536, 1048576], wagoBaselines = baselines, wagoRoundBytes = 4 * 1024 * 1024,
  jsRoundBytes = 4 * 1024 * 1024, warmup, mapPrefixTail, byteThreshold }) {
  const orders = ["forward", "reverse"];
  const hash = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
  const inputHash = build && hash(input);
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
    const roundBytes = engine === "wago" ? wagoRoundBytes : jsRoundBytes;
    const roundMiB = roundBytes / (1024 * 1024);
    const moduleHashes = build && Object.fromEntries(
      profiles.map((profile) => [profile, hash(`${build}/${engine}/${profile}.wasm`)]),
    );
    for (const length of sizes) {
      const calls = roundBytes / length;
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
        for (const baseline of wago ? wagoBaselines : baselines) {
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
                  assert.equal(row.bufferPhase, bufferPhase);
                  assert.equal(row.forwardOverlap, forwardOverlap);
                  if (outputAlias !== undefined) assert.equal(row.outputAlias ?? null, outputAlias);
                  if (warmup !== undefined) assert.equal(row.warmup ?? 2, warmup);
                  assert.equal(row.size, length);
                  assert.equal(row.calls, calls);
                  assert.equal(row.samplesNS.length, 9);
                  if (inputSpans !== undefined) assert.equal(row.inputSpans, inputSpans);
                  if (inputHalo !== undefined) assert.equal(row.inputHalo, inputHalo);
                  if (mapPrefixTail !== undefined) assert.equal(row.mapPrefixTail, mapPrefixTail);
                  if (byteThreshold !== undefined) assert.equal(row.byteThreshold, byteThreshold);
                }
                assert.equal(a.inputSha256, b.inputSha256);
                if (moduleHashes) {
                  assert.equal(a.inputSha256, inputHash);
                  assert.equal(a.sha256, moduleHashes[baseline]);
                  assert.equal(b.sha256, moduleHashes[candidate]);
                }
                return a.samplesNS.map((ns, i) => [
                  ns / 1e6,
                  b.samplesNS[i] / 1e6,
                ]);
              }
              const row = records.find((r) => r.name === kernel);
              assert.equal(row.length, length);
              assert.equal(row.callsPerRound, calls);
              assert.equal(row.samples.length, 9);
              assert.deepEqual(row.bufferPhases, bufferPhase === null ? undefined : [bufferPhase, bufferPhase]);
              assert.equal(row.forwardOverlap, forwardOverlap);
              if (outputAlias !== undefined) assert.equal(row.outputAlias ?? null, outputAlias);
              if (warmup !== undefined) assert.equal(row.warmup ?? 2, warmup);
              if (inputSpans !== undefined) assert.equal(row.inputSpans, inputSpans);
              if (inputHalo !== undefined) assert.equal(row.inputHalo, inputHalo);
              if (mapPrefixTail !== undefined) assert.equal(row.mapPrefixTail, mapPrefixTail);
              if (byteThreshold !== undefined) assert.equal(row.byteThreshold, byteThreshold);
              if (moduleHashes) {
                const order = index ? [candidate, baseline] : [baseline, candidate];
                assert.equal(row.inputSha256, inputHash);
                assert.deepEqual(row.moduleSha256, order.map((profile) => moduleHashes[profile]));
              }
              return row.samples.map(([a, b]) => (index ? [b, a] : [a, b]));
            });
            const throughput = (i) =>
              median(samples.map((pair) => (1000 * roundMiB) / pair[i])).toFixed(0);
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
