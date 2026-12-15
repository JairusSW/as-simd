import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { twoByteProfiles } from "./two-byte-profiles.mjs";
import { bmpStoreCapture, bmpStoreFile } from "./bmp-store-profiles.mjs";

const [arch, receipts, reference] = process.argv.slice(2);
const gates = process.argv.includes("--decoder-gates");
const fullMasks = process.argv.includes("--full-masks");
const swarBmpHeading = process.argv.includes("--swar-bmp-heading");
const swarBmpEntry = swarBmpHeading || process.argv.includes("--swar-bmp-entry");
const tunedBmpEntry = swarBmpEntry && process.argv.includes("--tuned-wago");
const swarBmp = swarBmpEntry || process.argv.includes("--swar-bmp");
const scalar = swarBmp || process.argv.includes("--scalar-transcode");
const hybrid = process.argv.includes("--encode-hybrid");
const sampled = process.argv.includes("--encode-entry-sampled");
const coldResume = process.argv.includes("--encode-entry-resume-call");
const resumed = process.argv.includes("--encode-entry-resume");
const wrapped = process.argv.includes("--encode-entry-wrap");
const leading = sampled || coldResume || resumed || wrapped || process.argv.includes("--encode-entry-split");
const bmpGroups = process.argv.includes("--encode-bmp-groups");
const bmpStores = bmpStoreCapture(process.argv);
const encodeMasks = bmpGroups || process.argv.includes("--encode-masks");
const fields = process.argv.includes("--encode-fields");
const probes = process.argv.includes("--encode-probes");
const lengths = process.argv.includes("--encode-lengths");
const highMasks = process.argv.includes("--encode-high-masks");
const two = twoByteProfiles(process.argv);
const bmp = two || probes || lengths || fields || highMasks || encodeMasks || bmpStores || process.argv.includes("--encode-bmp");
const split = process.argv.includes("--decoder-group-split");
const groups = split || process.argv.includes("--decoder-groups");
assert.ok([fullMasks, gates, groups, scalar, bmp, hybrid, leading].filter(Boolean).length <= 1);
assert.ok(arch === "arm64" || arch === "x64");
const modules = process.env.UTF_WASM_DIR ?? "build/utf-as-v-simdutf";
const profiles = fullMasks ? ["full-mask-stock", "full-mask-0-wago", "full-mask-1-wago"] :
  bmpStores ? ["stock", "bmp-store-control-wago", ...bmpStores.profiles.map(([, width, mode]) => bmpStoreFile(width, mode, "wago"))] :
  groups ? ["stock", "group-single-wago", "group-pair-wago"] :
  gates ? ["stock", "default-wago", "gate-mask-wago", "gate-entry-wago", "gate-probe-wago"] :
  swarBmp ? ["stock", "scalar-control", "scalar-packed", "scalar-bmp"] :
  scalar ? ["stock", "scalar-control-wago", "scalar-packed-wago"] :
  sampled ? ["stock", "leading-default-wago", "leading-entry-resume-wago", "leading-entry-sampled-wago"] :
  coldResume ? ["stock", "leading-default-wago", "leading-entry-resume-wago", "leading-entry-resume-call-wago"] :
  resumed ? ["stock", "leading-default-wago", "leading-entry-wrap-wago", "leading-entry-resume-wago"] :
  wrapped ? ["stock", "leading-default-wago", "leading-entry-mixed-wago", "leading-entry-wrap-wago"] :
  leading ? ["stock", "leading-default-wago", "leading-entry-wago", "leading-entry-split-wago", "leading-entry-mixed-wago"] :
  hybrid ? ["stock", "optimized-wago", "encode-1-wago", "encode-direct-wago", "encode-hybrid-wago", "encode-hybrid-mul-wago"] :
  two ? ["stock", ...["control", ...two.modes].map(mode => `encode-two-${mode}-wago`)] :
  lengths ? ["stock", ...["0", "popcount", "packed"].map(mode => `encode-lengths-${mode}-wago`)] :
  highMasks ? ["stock", "encode-high-control-wago", "encode-high-compare-wago", "encode-high-shift-wago"] :
  probes ? ["stock", "encode-probes-control-wago", "encode-probes-lazy-wago", "encode-probes-reuse-wago"] :
  fields ? ["stock", "bmp-fields-control-wago", "bmp-fields-hand", "bmp-fields-auto-wago"] :
  bmp ? ["stock", "bmp-control-wago", "bmp-hand", "bmp-auto-wago"] :
  ["stock", "default-wago", "supplementary-1-wago", "supplementary-entry-wago", "supplementary-fields-wago"];
if (split) profiles.push("group-pair-mixed-wago", "group-pair-interleave-wago");
if (tunedBmpEntry) profiles.splice(2, 2, "scalar-bmp-entry");
else if (swarBmpEntry) profiles.push("scalar-bmp-entry");
if (swarBmpHeading) profiles.push("scalar-bmp-heading");
if (encodeMasks) profiles.push("bmp-mask-hand", "bmp-mask-wago", "bmp-mask-pack-wago");
if (bmpGroups) profiles.push("bmp-shipping-wago", "bmp-pair-wago", "bmp-quad-wago");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const moduleHashes = new Map(profiles.map(profile => [profile, hash(readFileSync(join(modules, profile + ".wasm")))]));
const read = (dir, file) => {
  const path = join(dir, file + ".jsonl");
  const bytes = existsSync(path) ? readFileSync(path) : gunzipSync(readFileSync(path + ".gz"));
  return bytes.toString().trim().split("\n").map(JSON.parse);
};
const key = (direction, fixture) => JSON.stringify([direction, fixture]);
const expected = new Map();
for (const row of read(reference, "v8-forward")) {
  assert.equal(row.arch, arch);
  if (row.name === "stock utf-as") expected.set(key(row.direction, row.fixture), row);
}
assert.equal(expected.size, fullMasks ? 5 : swarBmpHeading ? 24 : swarBmpEntry ? 22 : swarBmp ? 20 : two ? 10 : bmpStores ? 8 : encodeMasks || fields || probes || lengths || highMasks ? 7 : bmp ? 6 : scalar ? 16 : gates || groups || hybrid || leading ? 8 : 10);
if (fullMasks) {
  // The Wago encode suite also runs the dense three-byte BMP fixture.
  const fixture = "Three-byte BMP", direction = "UTF-16 to UTF-8";
  const input = Buffer.from("世界漢字中文東京京都。".repeat(1024), "utf16le");
  expected.set(key(direction, fixture), {
    fixture, direction, inputSha256: hash(input), bytes: input.length,
    count: Math.ceil(16 * 1024 * 1024 / input.length),
  });
}

const samples = new Map();
for (const order of ["forward", "reverse"]) {
  const rows = read(receipts, "wago-" + order);
  assert.equal(rows.length, expected.size * profiles.length);
  for (const row of rows) {
    const fixture = key(row.direction, row.input);
    const source = expected.get(fixture);
    assert.ok(source, fixture);
    assert.equal(row.arch, arch === "x64" ? "amd64" : arch);
    assert.equal(row.revision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
    assert.equal(row.order, order);
    assert.equal(row.inputSha256, source.inputSha256);
    assert.equal(row.inputBytes, source.bytes);
    assert.equal(row.calls, source.count);
    assert.ok(moduleHashes.has(row.variant));
    assert.equal(row.moduleSha256, moduleHashes.get(row.variant));
    assert.equal(row.samplesNS.length, 9);
    assert.ok(row.samplesNS.every(ns => Number.isFinite(ns) && ns > 0));
    assert.equal(row.medianNS, row.samplesNS.toSorted((a, b) => a - b)[4]);
    const sampleKey = JSON.stringify([fixture, row.variant, order]);
    assert.ok(!samples.has(sampleKey), sampleKey);
    samples.set(sampleKey, row.medianNS);
  }
}
for (const [fixture, source] of expected) {
  const rates = Object.fromEntries(profiles.map(profile => {
    const forward = samples.get(JSON.stringify([fixture, profile, "forward"]));
    const reverse = samples.get(JSON.stringify([fixture, profile, "reverse"]));
    assert.ok(forward && reverse, fixture);
    return [profile, source.bytes * source.count * 1e9 / (1048576 * Math.sqrt(forward * reverse))];
  }));
  console.log(JSON.stringify({ arch, direction: source.direction, fixture: source.fixture, rates }));
}
