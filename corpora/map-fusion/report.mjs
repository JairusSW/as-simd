import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const [input, receipts] = process.argv.slice(2);
const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const inputDigest = hash(input);
const read = path => {
  const data = readFileSync(join(receipts, path));
  return (path.endsWith(".gz") ? gunzipSync(data) : data).toString().trim().split("\n").map(JSON.parse);
};
const median = samples => {
  assert.equal(samples.length, 9);
  return [...samples].sort((a, b) => a - b)[4];
};
const rate = (size, calls, multiplier, a, b) => size * calls * multiplier / (1048576 * Math.sqrt(a * b));
let matched = 0;
for (const path of readdirSync(receipts)) {
  const match = /^(x64|arm64)-map-(fusion|masked(?:-locals|-fused-loads|-exact-loads|-(?:word-)?exact-inputs)?|chain|(?:word-)?channel-chain|word-chain|word-uniform|clamp|reduction4?|statistics(?:-packed|-batch|-sum|-split|-loads|-mixed-counts)?)-(?:(node|bun)-(plain|hand|hand4|control|prior|extrema|saturation)|(wago4?))-forward-(\d+)\.jsonl(?:\.gz)?$/.exec(path);
  if (!match) continue;
  matched++;
  const [, arch, suite, engine, control, wago, size] = match;
  const channels = suite.endsWith("channel-chain");
  const phase = channels ? Number(process.env.AS_SIMD_BUFFER_PHASE ?? 0) : undefined;
  const placement = process.env.AS_SIMD_MAP_ALIAS_PLACEMENT ?? "first-input";
  const alias = (suite.endsWith("-exact-inputs") || suite === "masked-exact-loads") &&
    placement === "first-input" ? placement : undefined;
  const kernels = suite === "fusion" ? ["pcmLimit", "lumaThreshold", "floatGainBias"] :
    channels ? ["cameraToOpaqueArgb", "stereoToOffsetBinary", "inverseAlphaPreview"] :
    suite.startsWith("masked") ? ["maskedLuma", "maskedPcm"] :
    suite.startsWith("reduction") ? ["pcmMixPeak", "lumaBlendSum", "floatBlendSum"] :
    suite.startsWith("statistics") ? ["pcmStatistics", "lumaStatistics", "floatStatistics"] :
    ["pcmMixChain", "lumaMaskChain", "floatBlendChain"];
  const length = Number(size);
  const opposite = path.replace("-forward-", "-reverse-");
  const forward = read(path), reverse = read(opposite);
  const variant = wago ? "wago" : engine === "node" ? "v8" : "jsc";
  const modules = process.env.AS_SIMD_MAP_BUILD_DIR ?? `build/map-${suite}`;
  const digest = name => hash(`${modules}/${arch}-${variant}/${name}.wasm`);
  const calls = wago ? Math.min(33554432 / length, 32768) : 16777216 / length;
  const profiles = wago === "wago4" ? ["hand4", "auto"] :
    suite === "word-uniform" ? ["control", "extrema", "saturation", "auto"] :
    suite === "clamp" ? ["plain", "control", "auto"] : ["plain", "hand", "control", "auto"];
  if (wago !== "wago4" && (suite === "chain" || suite === "word-chain")) profiles.push("prior");
  assert.equal(forward.length, reverse.length);
  assert.equal(forward.length, kernels.length * (wago ? profiles.length : 1));
  for (const kernel of kernels) {
    if (wago) {
      for (const profile of profiles) {
        const a = forward.find(row => row.name === profile && row.kernel === kernel);
        const b = reverse.find(row => row.name === profile && row.kernel === kernel);
        for (const [r, order] of [[a, "forward"], [b, "reverse"]]) {
          assert.equal(r.order, order);
          assert.equal(r.arch, arch === "x64" ? "amd64" : "arm64");
          assert.equal(r.size, length);
          assert.equal(r.calls, calls);
          assert.equal(r.inputSha256, inputDigest);
          assert.equal(r.outputAlias, alias);
          if (phase !== undefined) assert.equal(r.bufferPhase, phase);
          assert.equal(r.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
          assert.equal(r.sha256, digest(profile));
          assert.equal(r.medianNS, median(r.samplesNS));
        }
        console.log(JSON.stringify({ arch, engine: wago, kernel, length, profile,
          rate: rate(length, calls, 1e9, a.medianNS, b.medianNS) }));
      }
    } else {
      const a = forward.find(row => row.name === kernel);
      const b = reverse.find(row => row.name === kernel);
      for (const r of [a, b]) {
        assert.equal(r.engine, engine === "node" ? "V8" : "JavaScriptCore");
        assert.equal(r.arch, arch);
        assert.equal(r.length, length);
        assert.equal(r.callsPerRound, calls);
        assert.equal(r.inputSha256, inputDigest);
        assert.equal(r.outputAlias, alias);
        if (phase !== undefined) assert.deepEqual(r.bufferPhases, [phase, phase]);
        assert.equal(r.median, median(r.samples.map(([first, second]) => first / second)));
      }
      const hashes = [digest(control), digest("auto")];
      assert.deepEqual(a.moduleSha256, hashes);
      assert.deepEqual(b.moduleSha256, [...hashes].reverse());
      const throughput = i => rate(length, calls, 1000,
        median(a.samples.map(t => t[i])), median(b.samples.map(t => t[1 - i])));
      console.log(JSON.stringify({ arch, engine: variant, kernel, length, control,
        baseline: throughput(0), rate: throughput(1), speedup: Math.sqrt(a.median / b.median) }));
    }
  }
}
assert.ok(matched, `No map-fusion timing receipts in ${receipts}`);
