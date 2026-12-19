import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2];
assert.ok(root, "usage: node report-x64-swar-saturation.mjs EXTRACTED_DIRECTORY");
const read = name => readFileSync(join(root, name));
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const manifest = JSON.parse(read("manifest.json"));
assert.equal(manifest.baseCommit, "dd22da5e");
assert.equal(manifest.assemblyscript, "0.28.21");
assert.equal(manifest.target, "x64");
assert.equal(manifest.candidate, "AS_SIMD_WORD_SAT_STREAM=multiply-mask-word");
assert.equal(manifest.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
for (const [name, expected] of Object.entries(manifest.files))
  assert.equal(digest(read(name)), expected, name);
const hash = name => manifest.files[`${name}.wasm`];
const inputHash = manifest.files["input.bin"];
assert.equal(inputHash, "584c28f40d3e00dd6aed43b80cec9f8df9e5c2c9967320f9c41c881fd02c4392");
assert.equal(read("wago-check.jsonl").toString().trim(), "All Wago variants matched the reference profile.");
const parse = name => read(name).toString().trim().split("\n").map(JSON.parse);
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const names = [
  "countEscapes", "csvSpecials", "htmlTextEscapes", "uriUnreserved", "hexDigits", "dnaCanonical",
  "utf8Codepoints", "base64Alphabet", "jsonWhitespace", "markdownEmphasisMarkers", "httpHeaderDelimiters",
  "pcmMix", "pcmResidual", "pcmMagnitude", "lumaBrightness", "lumaBlend", "thresholdImage",
  "morphologyHorizontalMax", "bitmapDifference", "raidParity", "vectorGain", "vectorBias",
  "complexConjugate", "packedByteSwap",
];
const results = [];
for (const [tag, length, phase] of [["short", 65536, 0], ["", 1048576, 0], ["shift", 1048576, 1]]) {
  const part = tag ? `${tag}-` : "";
  for (const order of ["forward", "reverse"]) {
    const v8 = parse(`sat-${part}${order}.jsonl`);
    assert.deepEqual(v8.map(row => row.name), names);
    for (const row of v8) {
      assert.equal(row.arch, "x64");
      assert.equal(row.length, length);
      assert.equal(row.inputSha256, inputHash);
      assert.equal(row.cpu, "AMD Ryzen 9 5950X 16-Core Processor");
      assert.equal(row.samples.length, 9);
      assert.deepEqual(row.moduleSha256, order === "forward" ? [hash("default"), hash("sat-word")] :
        [hash("sat-word"), hash("default")]);
      assert.equal(row.median, median(row.samples.map(([a, b]) => a / b)));
      assert.deepEqual(row.bufferPhases, [phase, phase]);
    }
    const pcm = v8.find(row => row.name === "pcmMix");
    results.push({ runtime: "V8", length, phase, order,
      ratio: order === "forward" ? pcm.median : 1 / pcm.median });

    const wago = parse(`wago-sat-${part}${order}.jsonl`);
    assert.equal(wago.length, names.length * 4);
    assert.deepEqual([...new Set(wago.map(row => row.kernel))].sort(), [...names].sort());
    const profiles = order === "forward" ? ["plain", "hand", "portable", "sat-word"] :
      ["sat-word", "portable", "hand", "plain"];
    for (let i = 0; i < names.length; i++) {
      assert.deepEqual(wago.slice(i * 4, i * 4 + 4).map(row => row.name), profiles);
    }
    for (const row of wago) {
      assert.equal(row.arch, "amd64");
      assert.equal(row.inputSha256, inputHash);
      assert.equal(row.bufferPhase, phase);
      assert.equal(row.order, order);
      assert.equal(row.sha256, hash(row.name === "portable" ? "default" : row.name));
      assert.equal(row.samplesNS.length, 9);
      assert.equal(row.medianNS, median(row.samplesNS));
    }
    const pair = wago.filter(row => row.kernel === "pcmMix");
    results.push({ runtime: "Wago", length, phase, order,
      ratio: pair.find(row => row.name === "portable").medianNS /
        pair.find(row => row.name === "sat-word").medianNS });
  }
}
for (const [tag, length, calls] of [["short-", 65536, 512], ["", 1048576, 32]]) {
  for (const order of ["forward", "reverse"]) {
    const [row] = parse(`jsc-sat-${tag}${order}.jsonl`);
    assert.equal(row.kernel, "pcmMix");
    assert.equal(row.length, length);
    assert.equal(row.calls, calls);
    assert.equal(row.samples.length, 9);
    assert.deepEqual(row.modules, order === "forward" ? ["default.wasm", "sat-word.wasm"] :
      ["sat-word.wasm", "default.wasm"]);
    const ratio = median(row.samples.map(([a, b]) => order === "forward" ? a / b : b / a));
    results.push({ runtime: "JavaScriptCore", length, phase: 0, order, ratio });
  }
}
for (const row of results) console.log(JSON.stringify(row));
