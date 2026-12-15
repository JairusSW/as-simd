import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const [arch, input, results, suite = "word-widened-mix"] = process.argv.slice(2);
const x64Pipeline = suite === "quarter-x64-pipeline";
const pipeline = suite === "quarter-pipeline" || x64Pipeline;
const v8Tile = suite === "quarter-v8-tile";
const quarter = suite === "quarter-swar" || pipeline || v8Tile;
const boxX64 = suite === "box-rolling-x64";
const boxQualified = suite === "box-rolling-qualified" || boxX64;
const boxRolling = suite === "box-rolling" || boxQualified;
const phase = v8Tile || x64Pipeline || boxRolling ? Number(process.env.AS_SIMD_BUFFER_PHASE ?? 0) : 0;
assert.ok(Number.isInteger(phase) && phase >= 0 && phase < 64);
const box = suite === "box-average" || boxRolling;
assert.ok(quarter || box || suite === "word-widened-mix");
const root = (quarter && process.env.AS_SIMD_QUARTER_ROOT) || (box && process.env.AS_SIMD_BOX_ROOT) || `build/${suite}`;
const receipts = results ?? `${root}/results/${arch}`;
const hash = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const inputSha256 = hash(input);
const median = samples => {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(value => Number.isFinite(value) && value > 0));
  return samples.toSorted((a, b) => a - b)[4];
};
const profiles = v8Tile ? ["plain", "native", "selected"] :
  pipeline ? ["plain", "native", "simd", "mixed2", "mixed4"] :
  boxRolling ? ["plain", "simd", "auto", "roll2", "roll4"] :
  box ? ["plain", "control", "simd", "word", "mixed", "auto"] :
  ["plain", "native", "polyfill", "control", "hand", "auto"];
if (quarter && !pipeline && !v8Tile) profiles.push("multiply");
if (x64Pipeline) profiles.push("previous");
if (boxX64) profiles.push("baseline");
const kernels = box ? ["boxBlur8", "boxBlur16"] : quarter ? ["lumaBlendQuarter", "lumaBlendQuarter16"] :
  ["pcmMix", "pcmSubtractClipped", "overlayLuma", "subtractLuma"];
const pairs = v8Tile ? [["plain-selected", "plain", "selected"], ["native-selected", "native", "selected"]] :
  pipeline ? [["native", "plain", "native"], ["simd", "native", "simd"],
  ["mixed2", "simd", "mixed2"], ["mixed4", "simd", "mixed4"]] :
  boxRolling ? [["plain-auto", "plain", "auto"], ["roll2", "auto", "roll2"], ["roll4", "auto", "roll4"],
    ["simd-roll4", "simd", "roll4"], ["plain-roll4", "plain", "roll4"]] :
  box ? ["simd", "word", "mixed", "control", "auto"].map(profile =>
  [profile, profile === "auto" ? "control" : "plain", profile]) : [
  ["plain", "plain", "auto"], ["polyfill", "polyfill", "auto"], ["control", "control", "auto"],
  ["hand", "hand", "auto"], ["native", "plain", "native"],
  ...(quarter ? [["multiply", "auto", "multiply"]] : []),
];
if (x64Pipeline) pairs.push(["previous", "previous", "native"], ["plain-tile", "plain", "simd"],
  ["previous-tile", "previous", "simd"]);
if (boxX64) pairs.push(["baseline-auto", "baseline", "auto"], ["baseline-roll2", "baseline", "roll2"],
  ["baseline-roll4", "baseline", "roll4"], ["plain-roll2", "plain", "roll2"], ["simd-roll2", "simd", "roll2"]);
const orders = ["forward", "reverse"];
const sizes = x64Pipeline || boxQualified ? [1024, 65536, 1048576] : [65536, 1048576];
const read = (name, order, size) =>
  readFileSync(`${receipts}/${name}-${order}-${size}.jsonl`, "utf8").trim().split("\n").map(JSON.parse);
for (const engine of v8Tile ? ["v8"] : ["v8", "jsc", "wago"]) {
  const hashes = Object.fromEntries(profiles.map(profile =>
    [profile, hash(`${root}/${arch}/${engine}/${profile}.wasm`)]));
  for (const size of sizes) {
    const roundMiB = box ? 32 : 4;
    const calls = roundMiB * 1048576 / size;
    const rate = (unit, [a, b]) => roundMiB * unit / Math.sqrt(a * b);
    for (const kernel of kernels) {
      if (engine === "wago") {
        const rates = Object.fromEntries(profiles.map(profile => [profile, rate(1e9, orders.map(order => {
          const rows = read(engine, order, size);
          assert.equal(rows.length, profiles.length * kernels.length);
          const [row, ...duplicates] = rows.filter(r => r.kernel === kernel && r.name === profile);
          assert.equal(duplicates.length, 0);
          assert.equal(row.arch, arch === "x64" ? "amd64" : arch);
          assert.equal(row.order, order);
          assert.equal(row.inputSha256, inputSha256);
          assert.equal(row.sha256, hashes[profile]);
          assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
          assert.equal(row.size, size);
          assert.equal(row.calls, calls);
          assert.equal(row.bufferPhase, phase);
          assert.equal(row.medianNS, median(row.samplesNS));
          return row.medianNS;
        }))]));
        console.log(JSON.stringify({ arch, engine, size, kernel, rates }));
        continue;
      }
      for (const [pair, base, next] of pairs) {
        const times = orders.map(order => {
          const rows = read(`${engine}-${pair}`, order, size);
          assert.equal(rows.length, kernels.length);
          const [row, ...duplicates] = rows.filter(r => r.name === kernel);
          assert.equal(duplicates.length, 0);
          assert.equal(row.arch, arch);
          assert.equal(row.engine, engine === "v8" ? "V8" : "JavaScriptCore");
          assert.equal(row.length, size);
          assert.equal(row.callsPerRound, calls);
          assert.equal(row.inputSha256, inputSha256);
          const modules = [hashes[base], hashes[next]];
          assert.deepEqual(row.moduleSha256, order === "forward" ? modules : modules.reverse());
          assert.deepEqual(row.bufferPhases, [phase, phase]);
          assert.equal(row.median, median(row.samples.map(([a, b]) => a / b)));
          const columns = [0, 1].map(i => median(row.samples.map(sample => sample[i])));
          return order === "forward" ? columns : columns.reverse();
        });
        const rates = Object.fromEntries([base, next].map((profile, i) =>
          [profile, rate(1000, times.map(columns => columns[i]))]));
        console.log(JSON.stringify({ arch, engine, size, kernel, rates }));
      }
    }
  }
}
