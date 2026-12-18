import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const [dir, input, receipts = "corpora/results", mode] = process.argv.slice(2);
assert.ok(mode === undefined ||
  ["binary-morphology", "native-binary-morphology", "wide", "wide-default", "wide-indexed", "wide-swar", "wide-swar-borrow", "wide-swar-stream", "wide-swar-indexed", "wide-swar-indexed-tail", "wide-swar-pairs", "wide-swar-cutoff", "wide-swar-ordered", "wide-swar-portable", "rows", "rows-default", "rows-wide", "rows-wide-default", "rows-wide-single", "rows-wide-loop",
    "rows-wide-index", "rows-wide-swar", "rows-gradient", "rows-gradient-default", "rows-gradient-stream", "rows-gradient-horizontal", "rows-gradient-horizontal-loads", "rows-gradient-horizontal-wide", "rows-gradient-rectangular", "rows-gradient-rectangular-words"].includes(mode));
const hash = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const inputDigest = hash(input);
const requestedPhase = process.env.AS_SIMD_BUFFER_PHASE;
const phase = requestedPhase === undefined ? undefined : Number(requestedPhase);
if (phase !== undefined) assert.ok(Number.isInteger(phase) && phase >= 0 && phase < 64);
const binaryMorphology = mode === "binary-morphology" || mode === "native-binary-morphology";
const shortRounds = binaryMorphology || mode?.startsWith("wide-swar") || mode === "rows-wide-swar";
const wordGradients = mode === "rows-gradient-rectangular-words";
const gradientKernels = ["gradientGray5x5", "gradientSigned7x3", "gradientDepth5x3", "gradientRGBA5x3"];
const digest = path => hash(join(dir, path + ".wasm"));
const parse = name => {
  const bytes = readFileSync(join(receipts, name));
  return (name.endsWith(".gz") ? gunzipSync(bytes) : bytes).toString("utf8")
    .trim().split("\n").map(JSON.parse);
};
const median = values => [...values].sort((a, b) => a - b)[4];
const rate = (length, calls, first, reverse, clock) =>
  length * calls * clock / (1048576 * Math.sqrt(first * reverse));

const captures = new Set(readdirSync(receipts));
if (mode === "wide-swar-portable") {
  const architectures = ["arm64", "x64"].filter(arch => [...captures].some(file => file.startsWith(arch + "-")));
  assert.ok(architectures.length, "missing portable window captures");
  const comparisons = ["v8", "jsc"].flatMap(engine =>
    ["native", "control", "hand"].flatMap(baseline =>
      ["ordered", "shift", "loads"].map(profile => `${engine}-${baseline}-to-${profile}`)));
  for (const arch of architectures) for (const size of [1024, 65536, 1048576]) {
    for (const order of ["forward", "reverse"]) for (const comparison of ["wago", ...comparisons]) {
      const file = `${arch}-${comparison}-${order}-${size}.jsonl`;
      assert.ok(captures.has(file) || captures.has(file + ".gz"), `missing capture ${file}`);
    }
  }
}
if (wordGradients) {
  const arch = /^(arm64|x64)-/.exec([...captures].find(name => /^(arm64|x64)-/.test(name)) ?? "")?.[1];
  assert.ok(arch, "missing packed gradient captures");
  const engines = (process.env.AS_SIMD_GRADIENT_ENGINES ?? "v8 jsc wago").trim().split(/\s+/);
  const names = engines.flatMap(engine => {
    assert.ok(["v8", "jsc", "wago"].includes(engine), `unknown engine ${engine}`);
    return engine === "wago" ? [engine] : ["plain", "control", "words2"].map(profile => `${engine}-${profile}-to-words4`);
  });
  for (const size of [65536, 1048576]) for (const order of ["forward", "reverse"]) for (const name of names) {
    const file = `${arch}-${name}-${order}-${size}.jsonl`;
    assert.ok(captures.has(file) || captures.has(file + ".gz"), `missing capture ${file}`);
  }
}
if (mode === "rows-wide-swar") {
  const arch = captures.has("arm64-wago-forward-65536.jsonl") ? "arm64" : "x64";
  for (const size of [65536, 1048576]) for (const order of ["forward", "reverse"]) {
    const names = ["wago", ...["v8", "jsc"].flatMap(engine =>
      ["plain-to-balanced", "fallback-to-balanced", "control-to-balanced", "hand-to-balanced", "balanced-to-chain"]
        .map(pair => engine + "-" + pair))];
    for (const name of names) {
      const capture = `${arch}-${name}-${order}-${size}.jsonl`;
      assert.ok(captures.has(capture), `missing capture ${capture}`);
    }
  }
}

for (const file of captures) {
  const pairs = /^(x64|arm64)-(v8|jsc|wago)(?:-(.+?))?-forward-(\d+)\.jsonl(?:\.gz)?$/.exec(file);
  const pairHost = pairs && (pairs[1] === "x64" ? "hub" : "arm64");
  const wago = pairs?.[2] === "wago" ? [file, pairHost, mode ?? "pairs", pairs[4]] :
    /^(hub|arm64)-window-(native(?:-auto|-overlap)?|size|cohort|streams|unary|swizzle|memory|chacha)-wago-forward(?:-(\d+))?\.jsonl$/.exec(file);
  const js = pairs && !wago ? [file, pairHost, mode ?? "pairs", pairs[3], pairs[2] === "v8" ? "node" : "bun", pairs[4]] :
    /^(hub|arm64)-window-(native|overlap|size|cohort)-([^-]+)-(node|bun)-forward-(\d+)\.jsonl$/.exec(file);
  if (!wago && !js) continue;
  const rows = parse(file);
  const reverse = parse(file.replace("-forward", "-reverse"));
  assert.equal(rows.length, reverse.length);
  if (wago) {
    const [, host, suite, size = "65536"] = wago;
    const arm64 = host === "arm64";
    const target = arm64 ? "arm64-wago" : "x64-wago";
    const expected = {
      native: ["native", "current", "0", "1", "2"],
      "native-auto": ["native", "current", "2", "roll2", "roll4", "roll8", "reload4", "reload8"],
      "native-overlap": ["native", "current", "roll4", "3", "4", "overlap", "zero"],
      pairs: ["current", "plain", "roll4", "pairs4", "pairs8", "pairs-overlap", "hand5", "hand6", "hand7"],
      wide: ["plain", "hand", "current", "tree2", "tree4", "tree-load4"],
      "wide-default": ["plain", "hand", "current", "default", "portable"],
      "wide-indexed": ["plain", "hand", "current", "auto"],
      "wide-swar": ["native", "fallback", "packed", "hand", "tree", "seeded"],
      "wide-swar-borrow": ["native", "fallback", "packed", "hand", "borrow", "shift"],
      "wide-swar-stream": ["native", "control", "hand", "stream"],
      "wide-swar-indexed": ["native", "control", "hand", "stream"],
      "wide-swar-indexed-tail": ["native", "stream", "ordered"],
      "wide-swar-pairs": ["native", "control", "hand", "stream", "pairs"],
      "wide-swar-ordered": ["native", "control", "hand", "pairs", "ordered", "shift"],
      "wide-swar-portable": ["native", "control", "hand", "ordered", "shift", "loads"],
      "binary-morphology": ["native", "control", "hand", "one", "two", "four"],
      "native-binary-morphology": ["native", "control", "hand", "roll4", "stream4", "stream8", "mask4"],
      rows: ["plain", "hand", "current", "rows-roll2", "rows-roll4", "rows-roll8", "rows-pairs4"],
      "rows-default": ["plain", "hand", "current", "default"],
      "rows-wide": ["plain", "hand", "current", "rows-tree2", "rows-tree4", "rows-tree-load4"],
      "rows-wide-default": ["plain", "hand", "current", "default"],
      "rows-wide-single": ["plain", "hand", "current", "rows-tree1"],
      "rows-wide-loop": ["plain", "hand", "current", "rows-tree1", "rows-tree1-chain", "rows-tree1-top", "rows-tree1-chain-top"],
      "rows-wide-index": ["plain", "hand", "current", "rows-tree1-chain", "rows-tree1-chain-index", "rows-tree4", "rows-tree4-index"],
      "rows-wide-swar": ["plain", "fallback", "control", "hand", "chain"],
      "rows-gradient": ["plain", "hand", "current", "rows-gradient2", "rows-gradient4", "rows-gradient8"],
      "rows-gradient-default": ["plain", "hand", "current", "default"],
      "rows-gradient-stream": ["plain", "hand", "current", "rows-gradient4", "rows-gradient-stream4", "rows-gradient-stream8"],
      "rows-gradient-horizontal": ["plain", "hand", "current", "horizontal-gradient2", "horizontal-gradient4", "horizontal-gradient8"],
      "rows-gradient-horizontal-loads": ["plain", "hand", "current", "horizontal-gradient4", "horizontal-gradient-load4", "horizontal-gradient-load8", "horizontal-gradient-preload4"],
      "rows-gradient-horizontal-wide": ["plain", "hand", "current", "horizontal-gradient-tree4"],
      "rows-gradient-rectangular": ["plain", "hand", "current", "rows-gradient-tree4"],
      "rows-gradient-rectangular-words": ["plain", "control", "words2", "words4"],
      size: ["native", ...["control", "min8", "min64", "min256"].map(profile => `${target}-${profile}`)],
      cohort: ["plain", "hand", "control", "auto"],
      streams: ["plain", "hand", "control", "auto"],
      unary: ["plain", "hand", "control", "auto"],
      swizzle: ["plain", "hand", "control", "auto"],
      memory: ["plain", "hand", "control", "auto"],
      chacha: ["plain", "hand", "control", "auto"],
    };
    const shortStreams = { streams: 5, unary: 6, swizzle: 1, memory: 5, chacha: 1 };
    const streams = Object.hasOwn(shortStreams, suite);
    const cohort = suite === "cohort" || streams;
    const kernels = wordGradients || suite === "rows-gradient-horizontal-wide" || suite === "rows-gradient-rectangular" ? 4 :
      binaryMorphology ? 2 : suite === "chacha" ? 1 : !cohort ? 3 : streams && Number(size) < 65536 ? shortStreams[suite] : 24;
    assert.equal(rows.length, kernels * expected[suite].length);
    if (wordGradients) {
      assert.deepEqual(new Set(rows.map(row => `${row.name}:${row.kernel}`)),
        new Set(expected[suite].flatMap(profile => gradientKernels.map(kernel => `${profile}:${kernel}`))));
    }
    for (const a of rows) {
      assert.ok(expected[suite].includes(a.name));
      const opposite = reverse.find(row => row.name === a.name && row.kernel === a.kernel);
      for (const [row, order] of [[a, "forward"], [opposite, "reverse"]]) {
        const module = binaryMorphology || suite === "pairs" || suite.startsWith("rows") || suite.startsWith("wide") ? `${target}/${a.name}` :
          cohort ? `cohort/${arm64 ? "wago-arm64" : "wago"}${streams ? `-${suite}` : ""}/${a.name}` : a.name;
        assert.equal(row.sha256, digest(module));
        assert.equal(row.inputSha256, inputDigest);
        assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
        assert.equal(row.arch, arm64 ? "arm64" : "amd64");
        assert.equal(row.order, order);
        if (phase !== undefined) assert.equal(row.bufferPhase, phase);
        assert.equal(row.size, Number(size));
        assert.equal(row.calls, cohort
          ? (streams ? Math.min(33554432 / row.size, 32768) : 33554432 / row.size)
          : Math.min(Math.floor((wordGradients ? 1048576 :
            shortRounds && !suite.startsWith("wide-swar-indexed") ? 4194304 : 16777216) / row.size), 32768));
        assert.equal(row.samplesNS.length, 9);
        assert.equal(row.medianNS, median(row.samplesNS));
      }
      console.log(JSON.stringify({
        host, suite, engine: "wago", profile: a.name, kernel: a.kernel, size: a.size,
        rate: rate(a.size, a.calls, a.medianNS, opposite.medianNS, 1e9),
      }));
    }
    continue;
  }
  const [, host, suite, profile, engine, size] = js;
  const arch = host === "hub" ? "x64" : "arm64";
  const target = arch + "-" + (engine === "node" ? "v8" : "jsc");
  const adaptive = suite === "pairs" && /^(current|hand5)-adaptive$/.exec(profile);
  const pairCohort = suite === "pairs" && /^(current|plain)-cohort$/.exec(profile);
  const modules = pairCohort ? ["cohort/" + pairCohort[1], "cohort/auto"] :
    adaptive ? [target + "/" + adaptive[1], target + "/adaptive"] :
    binaryMorphology || suite.startsWith("rows") || suite.startsWith("wide") ? profile.split("-to-").map(name => target + "/" + name) :
    suite === "pairs" ? [target + "/current", target + "/" + profile] :
    suite === "native" || suite === "overlap" ? ["current", profile] : suite === "size"
    ? [target + "-control", target + "-" + profile]
    : ["cohort/" + (profile === "control" ? target + "-control" : profile), "cohort/" + target + "-auto"];
  const hashes = modules.map(digest);
  assert.equal(rows.length, wordGradients || suite === "rows-gradient-horizontal-wide" || suite === "rows-gradient-rectangular" ? 4 :
    binaryMorphology ? 2 : suite === "cohort" || pairCohort ? 24 : 3);
  if (wordGradients) assert.deepEqual(new Set(rows.map(row => row.name)), new Set(gradientKernels));
  for (const a of rows) {
    const r = reverse.find(row => row.name === a.name);
    for (const row of [a, r]) {
      assert.equal(row.name, a.name);
      assert.equal(row.inputSha256, inputDigest);
      assert.equal(row.arch, arch);
      assert.equal(row.engine, engine === "node" ? "V8" : "JavaScriptCore");
      if (phase !== undefined) assert.deepEqual(row.bufferPhases, [phase, phase]);
      assert.equal(row.length, Number(size));
      const bytes = wordGradients ? 1048576 : shortRounds ? 4194304 :
        suite === "pairs" || suite.startsWith("rows") || suite.startsWith("wide") ? 16777216 : suite === "cohort" ? 33554432 :
        row.length >= 65536 ? 67108864 : 1048576;
      assert.equal(row.callsPerRound, Math.floor(bytes / row.length));
      assert.equal(row.samples.length, 9);
      assert.equal(row.median, median(row.samples.map(([x, y]) => x / y)));
    }
    assert.deepEqual(a.moduleSha256, hashes);
    assert.deepEqual(r.moduleSha256, [...hashes].reverse());
    const throughput = j => rate(a.length, a.callsPerRound,
      median(a.samples.map(x => x[j])), median(r.samples.map(x => x[1 - j])), 1000);
    console.log(JSON.stringify({
      host, suite, engine, profile, kernel: a.name, size: a.length, baseline: throughput(0),
      rate: throughput(1), speedup: Math.sqrt(a.median / r.median),
    }));
  }
}
