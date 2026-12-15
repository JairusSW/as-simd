import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { twoByteProfiles } from "./two-byte-profiles.mjs";
import { bmpStoreCapture, bmpStoreFile } from "./bmp-store-profiles.mjs";

const directory = process.argv[2] ?? "build/utf-as-v-simdutf";
const includeEntry = process.argv.includes("--encode-entry");
const sampled = process.argv.includes("--encode-entry-sampled");
const coldResume = process.argv.includes("--encode-entry-resume-call");
const resumed = process.argv.includes("--encode-entry-resume");
const wrapped = process.argv.includes("--encode-entry-wrap");
const leading = sampled || coldResume || resumed || wrapped || process.argv.includes("--encode-entry-split");
const hybrid = process.argv.includes("--encode-hybrid");
const bmpGroups = process.argv.includes("--encode-bmp-groups");
const bmpStores = bmpStoreCapture(process.argv);
const encodeMasks = bmpGroups || process.argv.includes("--encode-masks");
const fields = process.argv.includes("--encode-fields");
const probes = process.argv.includes("--encode-probes");
const lengths = process.argv.includes("--encode-lengths");
const highMasks = process.argv.includes("--encode-high-masks");
const two = twoByteProfiles(process.argv);
const bmp = two || probes || lengths || fields || highMasks || encodeMasks || bmpStores || process.argv.includes("--encode-bmp");
const fullMasks = process.argv.includes("--full-masks");
const encodeOnly = fullMasks || bmp || hybrid || includeEntry || leading || process.argv.includes("--encode");
const supplementary = process.argv.includes("--supplementary");
const gates = process.argv.includes("--decoder-gates");
const swarBmpHeading = process.argv.includes("--swar-bmp-heading");
const swarBmpEntry = swarBmpHeading || process.argv.includes("--swar-bmp-entry");
const swarBmp = swarBmpEntry || process.argv.includes("--swar-bmp");
const scalar = swarBmp || process.argv.includes("--scalar-transcode");
const split = process.argv.includes("--decoder-group-split");
const groups = split || process.argv.includes("--decoder-groups");
const decodeOnly = groups || gates;
assert.ok([encodeOnly, supplementary, gates, groups, scalar].filter(Boolean).length <= 1);
const names = ["simdutf validated", "simdutf valid input", "stock utf-as", scalar ? "SWAR utf-as" : "optimized utf-as"];
if (scalar) names.push("Packed SWAR");
if (swarBmp) names.push("Packed BMP");
if (swarBmpEntry) names.push("Packed BMP entry");
if (swarBmpHeading) names.push("Packed BMP heading");
if (bmpStores) names.push(...bmpStores.profiles.map(([name]) => name));
else if (two) names.push(...two.modes);
else if (lengths) names.push("Two popcounts", "Packed counts");
else if (highMasks) names.push("Unsigned range", "High-bit shift");
else if (probes) names.push("Lazy surrogate mask", "Reused ASCII mask");
else if (fields) names.push("Handwritten fields", "Automatic fields");
else if (bmp) names.push("Handwritten BMP", "Automatic BMP");
if (encodeMasks) names.push("Handwritten mask", "Automatic mask", "Mask with BMP");
if (bmpGroups) names.push("Previous default", "BMP pairs", "BMP quads");
if (fullMasks) names.push("Full mask reduction");
if (encodeOnly && !bmp && !leading && !fullMasks) names.push("SIMD code points", "SIMD direct");
if (sampled) names.push("Resumed entry", "Sampled entry");
else if (coldResume) names.push("Resumed entry", "Outlined surrogate branch");
else if (resumed) names.push("Wrapped entry", "Resumed entry");
else if (wrapped) names.push("Mixed split entry", "Wrapped entry");
else if (leading) names.push("Inline entry", "Split entry", "Mixed split entry");
if (includeEntry) names.push("GP probe + SIMD");
if (hybrid) names.push("SIMD + GP packing", "SIMD + GP multiply");
if (supplementary) names.push("SIMD code points", "GP probe + SIMD", "Halfword dot + SIMD");
if (gates) names.push("Continuation mask", "GP entry", "GP reentry");
if (groups) names.push("Paired windows");
if (split) names.push("More GP lanes", "Interleaved GP lanes");
const orders = ["forward", "reverse"];
const fixtures = ["ASCII", "Supplementary", "Canada JSON", "Twitter JSON", "Chinese HTML"];
if (decodeOnly || scalar || hybrid || leading) fixtures.push("after-ascii", "after-bmp", "repeated-runs");
if (bmp || swarBmp) fixtures.push("Three-byte BMP");
if (bmpStores) fixtures.push("Three-byte after short ASCII");
if (swarBmpEntry) fixtures.push("Three-byte after ASCII");
if (swarBmpHeading) fixtures.push("Three-byte after short ASCII");
if (encodeMasks || fields || probes || lengths || highMasks || two || swarBmp || bmpStores) fixtures.push("Mixed BMP widths");
if (two) fixtures.push("Two-byte text", "Two-byte after ASCII", "Russian HTML");
const directions = decodeOnly ? ["UTF-8 to UTF-16"] : encodeOnly ? ["UTF-16 to UTF-8"] : ["UTF-8 to UTF-16", "UTF-16 to UTF-8"];
function read(engine, order) {
  const path = join(directory, `${engine}-${order}.jsonl`);
  const contents = existsSync(path) ? readFileSync(path) : gunzipSync(readFileSync(path + ".gz"));
  const rows = contents.toString().trim().split("\n").map(JSON.parse);
  assert.equal(rows.length, names.length * fixtures.length * directions.length);
  assert.ok(rows.every(row => row.order === order && ["arm64", "x64"].includes(row.arch ?? row.nativeBackend)));
  if (fullMasks) assert.ok(rows.every(row => row.profile === "full-masks"));
  if (supplementary) assert.ok(rows.every(row => row.profile === "supplementary"));
  if (gates) assert.ok(rows.every(row => row.profile === "decoder-gates"));
  if (scalar) assert.ok(rows.every(row => row.profile === (swarBmp ? "swar-bmp" : "scalar-transcode") && /^[a-f0-9]{64}$/.test(row.packedSwarSha256)));
  if (groups) assert.ok(rows.every(row => row.profile === (split ? "decoder-group-split" : "decoder-groups")));
  if (hybrid) assert.ok(rows.every(row => row.profile === "encode-hybrid" && /^[0-9a-f]{64}$/.test(row.hybridSha256) &&
    /^[0-9a-f]{64}$/.test(row.hybridMultiplySha256)));
  if (bmp) assert.ok(rows.every(row =>
    row.profile === (bmpStores ? bmpStores.id : two ? two.name : lengths ? "encode-lengths" : highMasks ? "encode-high-masks" : probes ? "encode-probes" : fields ? "encode-fields" : bmpGroups ? "encode-bmp-groups" : encodeMasks ? "encode-masks" : "encode-bmp") &&
      row.bmpSha256?.length === (bmpStores ? bmpStores.profiles.length : two ? two.modes.length : bmpGroups ? 8 : encodeMasks ? 5 : 2)));
  return rows;
}
const median = values => {
  assert.equal(values.length, 9);
  assert.ok(values.every(value => Number.isFinite(value) && value > 0));
  return values.toSorted((a, b) => a - b)[4];
};
const fixturesByDirection = new Map();
for (const [engine, runtime] of [["v8", "V8"], ["jsc", "JavaScriptCore"]]) {
  const data = orders.map(order => read(engine, order));
  if (fullMasks || swarBmp || hybrid || two || probes || lengths || highMasks || leading || bmpStores) {
    const modules = process.env.UTF_WASM_DIR ?? "build/utf-as-v-simdutf";
    const files = bmpStores ? { stockSha256: "stock", optimizedSha256: `bmp-store-control-${engine}` } :
      fullMasks ? { stockSha256: "full-mask-stock", optimizedSha256: `full-mask-0-${engine}`,
      fullMaskSha256: `full-mask-1-${engine}` } : swarBmp ? { stockSha256: "stock", optimizedSha256: "scalar-control", packedSwarSha256: "scalar-packed",
      packedBmpSha256: "scalar-bmp", ...(swarBmpEntry && { packedBmpEntrySha256: "scalar-bmp-entry" }),
      ...(swarBmpHeading && { packedBmpHeadingSha256: "scalar-bmp-heading" }) } :
      leading ? { stockSha256: "stock", optimizedSha256: `leading-default-${engine}` } :
      two ? { stockSha256: "stock", optimizedSha256: `encode-two-control-${engine}` } :
      lengths ? { stockSha256: "stock", optimizedSha256: `encode-lengths-0-${engine}` } :
      highMasks ? { stockSha256: "stock", optimizedSha256: `encode-high-control-${engine}` } :
      probes ? { stockSha256: "stock", optimizedSha256: `encode-probes-control-${engine}` } : {
      stockSha256: "stock", optimizedSha256: `optimized-${engine}`, pointsSha256: `encode-1-${engine}`,
      directSha256: `encode-direct-${engine}`, hybridSha256: `encode-hybrid-${engine}`,
      hybridMultiplySha256: `encode-hybrid-mul-${engine}`,
    };
    if (probes || two || lengths || highMasks) {
      const family = two ? "encode-two" : lengths ? "encode-lengths" : highMasks ? "encode-high" : "encode-probes";
      const modes = two ? two.modes : lengths ? ["popcount", "packed"] : highMasks ? ["compare", "shift"] : ["lazy", "reuse"];
      const hashes = modes.map(mode => createHash("sha256")
        .update(readFileSync(join(modules, `${family}-${mode}-${engine}.wasm`))).digest("hex"));
      for (const rows of data) for (const row of rows) assert.deepEqual(row.bmpSha256, hashes);
    }
    if (bmpStores) {
      const hashes = bmpStores.profiles.map(([, width, mode]) => createHash("sha256")
        .update(readFileSync(join(modules, bmpStoreFile(width, mode, engine) + ".wasm"))).digest("hex"));
      for (const rows of data) for (const row of rows) assert.deepEqual(row.bmpSha256, hashes);
    }
    if (leading) {
      const modes = sampled ? ["entry-resume", "entry-sampled"] :
        coldResume ? ["entry-resume", "entry-resume-call"] : resumed ? ["entry-wrap", "entry-resume"] :
        wrapped ? ["entry-mixed", "entry-wrap"] : ["entry", "entry-split", "entry-mixed"];
      const hashes = modes.map(mode => createHash("sha256")
        .update(readFileSync(join(modules, `leading-${mode}-${engine}.wasm`))).digest("hex"));
      for (const rows of data) for (const row of rows) {
        assert.equal(row.profile, sampled ? "encode-entry-sampled" : coldResume ? "encode-entry-resume-call" :
          resumed ? "encode-entry-resume" :
          wrapped ? "encode-entry-wrap" : "encode-entry-split");
        assert.deepEqual(row.leadingSha256, hashes);
      }
    }
    for (const [field, file] of Object.entries(files)) {
      const sha256 = createHash("sha256").update(readFileSync(join(modules, file + ".wasm"))).digest("hex");
      assert.ok(data.every(rows => rows.every(row => row[field] === sha256)), `${engine}/${file} hash`);
    }
  }
  for (const direction of directions) for (const fixture of fixtures) {
    const reference = data[0].find(row => row.fixture === fixture && row.direction === direction);
    const key = `${direction}/${fixture}`;
    const footprint = ["arch", "profile", "inputSha256", "stockSha256", "nativeSha256", "nativeBackend", "bytes", "count"]
      .map(field => reference[field]);
    if (fixturesByDirection.has(key)) assert.deepEqual(footprint, fixturesByDirection.get(key), key);
    else fixturesByDirection.set(key, footprint);
    const rates = {};
    for (const name of names) {
      const times = data.map(rows => {
        const matching = rows.filter(row => row.fixture === fixture && row.direction === direction && row.name === name);
        assert.equal(matching.length, 1);
        const [row] = matching;
        assert.equal(row.engine, runtime);
        for (const key of ["arch", "profile", "inputSha256", "stockSha256", "optimizedSha256", "fullMaskSha256", "pointsSha256", "directSha256", "entrySha256", "halfwordSha256",
          "groupSha256", "packedSwarSha256", "packedBmpSha256", "packedBmpEntrySha256", "packedBmpHeadingSha256", "hybridSha256", "hybridMultiplySha256", "nativeSha256", "nativeBackend", "bytes", "count"])
          assert.equal(row[key], reference[key]);
        assert.deepEqual(row.gateSha256, reference.gateSha256);
        assert.deepEqual(row.splitSha256, reference.splitSha256);
        assert.deepEqual(row.bmpSha256, reference.bmpSha256);
        return median(row.ms);
      });
      rates[name] = reference.bytes * reference.count * 1000 / (1048576 * Math.sqrt(times[0] * times[1]));
    }
    console.log(JSON.stringify({ runtime, backend: reference.nativeBackend, fixture, direction, rates }));
  }
}
