import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
assert.ok(dir, "usage: node report-cheap-scanners.mjs EXTRACTED_CAPTURE");
const read = (name) => readFileSync(join(dir, name));
const hash = (name) => createHash("sha256").update(read(name)).digest("hex");
const rows = (name) => read(name).toString().trim().split("\n").map(JSON.parse);
const middle = (values) =>
  values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
const geometric = (a, b) => Math.sqrt(a * b);
const manifest = JSON.parse(read("manifest.json"));
for (const [file, digest] of Object.entries(manifest.sha256))
  assert.equal(hash(file), digest, file);

const inputHash = hash("input.bin");
const length = manifest.length ?? 1048576;
const calls = manifest.calls ?? 32;
const mib = (length * calls) / 1048576;
const round = (n) => Number(n.toFixed(3));
for (const suite of ["main", "independent"]) {
  const kernels =
    suite === "main"
      ? ["utf8Codepoints"]
      : ["asciiBytes", "highBytes", "zeroBytes"];
  const baseHash = hash(`${suite}/baseline.wasm`);
  const autoHash = hash(`${suite}/candidate.wasm`);
  const prefix = suite === "main" ? "cheap-" : "";
  const v8 = ["forward", "reverse"].map((order) =>
    rows(`${suite}/${prefix}v8-${order}.jsonl`),
  );
  const wago = ["forward", "reverse"].map((order) =>
    rows(`${suite}/${prefix}wago-${order}.jsonl`),
  );
  assert.equal(v8[0].length, suite === "main" ? 24 : 3);
  assert.equal(v8[1].length, v8[0].length);
  assert.equal(wago[0].length, suite === "main" ? 24 * 4 : 3 * 2);
  assert.equal(wago[1].length, wago[0].length);
  for (const kernel of kernels) {
    for (const engine of ["v8", "jsc", "wago"]) {
      let times;
      let ratios;
      if (engine === "v8") {
        const [forward, reverse] = v8.map((all) =>
          all.find((row) => row.name === kernel),
        );
        assert.ok(forward && reverse);
        for (const row of [forward, reverse]) {
          assert.equal(row.inputSha256, inputHash);
          assert.equal(row.length, length);
          assert.equal(row.callsPerRound, calls);
          assert.equal(row.samples.length, 9);
          assert.equal(row.median, middle(row.samples.map(([a, b]) => a / b)));
        }
        assert.deepEqual(forward.moduleSha256, [baseHash, autoHash]);
        assert.deepEqual(reverse.moduleSha256, [autoHash, baseHash]);
        ratios = [forward.median, 1 / reverse.median];
        times = [
          geometric(
            middle(forward.samples.map((pair) => pair[0])),
            middle(reverse.samples.map((pair) => pair[1])),
          ),
          geometric(
            middle(forward.samples.map((pair) => pair[1])),
            middle(reverse.samples.map((pair) => pair[0])),
          ),
        ].map((ms) => ms * 1e6);
      } else if (engine === "jsc") {
        const [forward, reverse] = ["forward", "reverse"].map((order) =>
          rows(
            `${suite}/${prefix}jsc-${suite === "main" ? "" : kernel + "-"}${order}.jsonl`,
          ),
        );
        assert.equal(forward.length, 1);
        assert.equal(reverse.length, 1);
        for (const row of [forward[0], reverse[0]]) {
          assert.equal(row.kernel, kernel);
          assert.equal(row.length, length);
          assert.equal(row.calls, calls);
          assert.equal(row.samples.length, 9);
          assert.equal(row.sampleOrder, "alternating");
          assert.equal(row.warmupCalls, 2048);
        }
        const candidateName =
          suite === "main" ? "cheap-count.wasm" : "auto.wasm";
        const modulePath = (name) =>
          manifest.fixture ? `${suite}/${name}` : name;
        assert.deepEqual(forward[0].modules, [
          modulePath("portable.wasm"),
          modulePath(candidateName),
        ]);
        assert.deepEqual(reverse[0].modules, [
          modulePath(candidateName),
          modulePath("portable.wasm"),
        ]);
        ratios = [
          middle(forward[0].samples.map(([a, b]) => a / b)),
          1 / middle(reverse[0].samples.map(([a, b]) => a / b)),
        ];
        times = [
          geometric(
            middle(forward[0].samples.map((pair) => pair[0])),
            middle(reverse[0].samples.map((pair) => pair[1])),
          ),
          geometric(
            middle(forward[0].samples.map((pair) => pair[1])),
            middle(reverse[0].samples.map((pair) => pair[0])),
          ),
        ];
      } else {
        const baselineName = "portable",
          candidateName = suite === "main" ? "cheap-count" : "auto";
        const selected = wago.map((all) => {
          const group = all.filter((row) => row.kernel === kernel);
          const base = group.find((row) => row.name === baselineName);
          const auto = group.find((row) => row.name === candidateName);
          assert.ok(base && auto);
          for (const [row, digest] of [
            [base, baseHash],
            [auto, autoHash],
          ]) {
            assert.equal(row.inputSha256, inputHash);
            assert.equal(row.size, length);
            assert.equal(row.calls, calls);
            assert.equal(row.wagoRevision, manifest.wagoRevision);
            assert.equal(row.sha256, digest);
            assert.equal(row.samplesNS.length, 9);
            assert.equal(row.medianNS, middle(row.samplesNS));
          }
          return [base.medianNS, auto.medianNS];
        });
        ratios = selected.map(([base, auto]) => base / auto);
        times = [0, 1].map((i) => geometric(selected[0][i], selected[1][i]));
      }
      console.log(
        JSON.stringify({
          suite,
          kernel,
          engine,
          baselineMiBs: round((mib * 1e9) / times[0]),
          candidateMiBs: round((mib * 1e9) / times[1]),
          speedup: round(geometric(ratios[0], ratios[1])),
          orders: ratios.map(round),
        }),
      );
    }
  }
}
