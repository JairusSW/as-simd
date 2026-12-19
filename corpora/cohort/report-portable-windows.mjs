import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2];
assert.ok(root, "pass the extracted portable-windows directory");
const read = path => readFileSync(join(root, path));
const manifest = JSON.parse(read("manifest.json"));
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
for (const [path, expected] of Object.entries(manifest.hashes))
  assert.equal(sha(read(path)), expected, path);
assert.equal(manifest.inputSha256, manifest.hashes["input.bin"]);
const rows = path => read(path).toString().trim().split("\n").map(JSON.parse);
const median = values => [...values].sort((a, b) => a - b)[4];
const geo = values => Math.exp(values.reduce((sum, value) => sum + Math.log(value), 0) / values.length);
const close = (a, b) => assert.ok(Math.abs(a / b - 1) < 1e-8, `${a} != ${b}`);

function jsRatios(path, arch, engine, size, order, names, control, selected) {
  const data = rows(path);
  assert.equal(data.length, names.length);
  assert.deepEqual(new Set(data.map(row => row.name)), new Set(names));
  const result = new Map();
  for (const row of data) {
    assert.equal(row.arch, arch);
    assert.equal(row.engine, engine === "node" ? "V8" : "JavaScriptCore");
    assert.equal(row.length, size);
    assert.equal(row.callsPerRound, 8388608 / size);
    assert.equal(row.inputSha256, manifest.inputSha256);
    assert.deepEqual(row.bufferPhases, [0, 0]);
    const pair = order === "forward" ? [control, selected] : [selected, control];
    assert.deepEqual(row.moduleSha256, pair.map(name => manifest.hashes[name]));
    assert.equal(row.samples.length, 9);
    assert.ok(row.samples.every(pair => pair.length === 2 && pair.every(value => value > 0)));
    close(row.median, median(row.samples.map(([a, b]) => a / b)));
    result.set(row.name, order === "forward" ? row.median : 1 / row.median);
  }
  return result;
}

function shellRatios(path, size, order, names, controlName, selectedName) {
  const data = rows(path);
  assert.equal(data.length, names.length);
  assert.deepEqual(new Set(data.map(row => row.kernel)), new Set(names));
  const result = new Map();
  for (const row of data) {
    assert.equal(row.length, size);
    assert.equal(row.calls, 67108864 / size);
    assert.equal(row.warmupCalls, 2048);
    assert.equal(row.sampleOrder, "alternating");
    const pair = order === "forward" ? [controlName, selectedName] : [selectedName, controlName];
    assert.deepEqual(row.modules.map(path => path.split("/").at(-1)), pair);
    assert.equal(row.samples.length, 9);
    assert.ok(row.samples.every(pair => pair.length === 2 && pair.every(value => value > 0)));
    result.set(row.kernel, median(row.samples.map(([a, b]) => order === "forward" ? a / b : b / a)));
  }
  return result;
}

function wagoRatios(path, arch, size, order, names, profiles) {
  const data = rows(path);
  assert.equal(data.length, names.length * Object.keys(profiles).length);
  const byKernel = new Map();
  for (const row of data) {
    assert.equal(row.arch, arch === "x64" ? "amd64" : "arm64");
    assert.equal(row.size, size);
    assert.equal(row.calls, 8388608 / size);
    assert.equal(row.order, order);
    assert.equal(row.inputSha256, manifest.inputSha256);
    assert.equal(row.wagoRevision, manifest.wagoRevision);
    assert.equal(row.sha256, manifest.hashes[profiles[row.name]], row.name);
    assert.equal(row.samplesNS.length, 9);
    assert.equal(row.medianNS, median(row.samplesNS));
    assert.ok(row.samplesNS.every(value => value > 0));
    assert.ok(names.includes(row.kernel));
    if (!byKernel.has(row.kernel)) byKernel.set(row.kernel, new Map());
    assert.ok(!byKernel.get(row.kernel).has(row.name));
    byKernel.get(row.kernel).set(row.name, row.medianNS);
  }
  assert.deepEqual(new Set(byKernel.keys()), new Set(names));
  const ratios = new Map(), stock = new Map();
  for (const [name, times] of byKernel) {
    assert.deepEqual(new Set(times.keys()), new Set(Object.keys(profiles)));
    ratios.set(name, times.get(profiles.portable ? "portable" : "control") / times.get("selected"));
    if (profiles.plain) stock.set(name, times.get("plain") / times.get("selected"));
  }
  return { ratios, stock };
}

const applicationNames = [
  "countEscapes", "csvSpecials", "htmlTextEscapes", "uriUnreserved", "hexDigits", "dnaCanonical",
  "utf8Codepoints", "base64Alphabet", "jsonWhitespace", "markdownEmphasisMarkers",
  "httpHeaderDelimiters", "pcmMix", "pcmResidual", "pcmMagnitude", "lumaBrightness",
  "lumaBlend", "thresholdImage", "morphologyHorizontalMax", "bitmapDifference", "raidParity",
  "vectorGain", "vectorBias", "complexConjugate", "packedByteSwap",
];
for (const arch of ["arm64", "x64"]) for (const size of manifest.sizes) {
  for (const engine of arch === "arm64" ? ["node", "bun", "wago"] : ["node", "jsc", "wago"]) {
    const pairs = ["forward", "reverse"].map(order => {
      const path = `receipts/${arch}/${engine}-${order}-${size}.jsonl`;
      if (engine === "wago") return wagoRatios(path, arch, size, order, applicationNames,
        { plain: "plain.wasm", hand: "hand.wasm", portable: "control.wasm", selected: "selected.wasm" });
      return { ratios: engine === "jsc"
        ? shellRatios(path, size, order, ["morphologyHorizontalMax"], "portable.wasm", "selected.wasm")
        : jsRatios(path, arch, engine, size, order, applicationNames, "control.wasm", "selected.wasm") };
    });
    const result = { arch, size, engine,
      morphology: geo(pairs.map(pair => pair.ratios.get("morphologyHorizontalMax"))) };
    if (engine !== "jsc") result.cohort = geo(applicationNames.map(name =>
      geo(pairs.map(pair => pair.ratios.get(name)))));
    if (engine === "wago") result.morphologyVsStock = geo(pairs.map(pair => pair.stock.get("morphologyHorizontalMax")));
    console.log(JSON.stringify(result));
  }
}

const windowNames = ["maximum", "minimum", "parity"];
for (const arch of ["arm64", "x64"]) for (const engine of arch === "arm64"
  ? ["node", "bun", "wago"] : ["node", "jsc", "wago"]) {
  const pairs = ["forward", "reverse"].map(order => {
    const base = `three-window/receipts/${arch}`;
    if (engine === "wago") return wagoRatios(`${base}/wago-${order}.jsonl`, arch, 1048576,
      order, windowNames, { control: "three-window/control.wasm", selected: "three-window/selected.wasm" }).ratios;
    if (engine === "jsc") return new Map(windowNames.map(name => [name,
      shellRatios(`${base}/jsc-${name}-${order}.jsonl`, 1048576, order, [name],
        "control.wasm", "selected.wasm").get(name)]));
    return jsRatios(`${base}/${engine}-${order}.jsonl`, arch, engine, 1048576,
      order, windowNames, "three-window/control.wasm", "three-window/selected.wasm");
  });
  console.log(JSON.stringify({ arch, engine, threeWindows: Object.fromEntries(windowNames.map(name =>
    [name, geo(pairs.map(pair => pair.get(name)))])) }));
}
