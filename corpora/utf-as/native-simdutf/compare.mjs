import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { hostSnapshot } from "../../host-snapshot.mjs";
import { lateRuns } from "../late-runs.mjs";
import { twoByteProfiles } from "./two-byte-profiles.mjs";
import { bmpAfterHeading, bmpStoreCapture, bmpStoreFile } from "./bmp-store-profiles.mjs";

const [order] = process.argv.slice(2);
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
const current = process.argv.includes("--current");
const supplementary = process.argv.includes("--supplementary");
const gates = process.argv.includes("--decoder-gates");
const swarBmpHeading = process.argv.includes("--swar-bmp-heading");
const swarBmpEntry = swarBmpHeading || process.argv.includes("--swar-bmp-entry");
const swarBmp = swarBmpEntry || process.argv.includes("--swar-bmp");
const scalar = swarBmp || process.argv.includes("--scalar-transcode");
const split = process.argv.includes("--decoder-group-split");
const groups = split || process.argv.includes("--decoder-groups");
const decodeOnly = gates || groups;
assert.ok([current, encodeOnly, supplementary, gates, groups, scalar].filter(Boolean).length <= 1);
assert.ok(["forward", "reverse", "check"].includes(order));
const root = process.env.UTF_WASM_DIR ?? "build/utf-as-v-simdutf";
const utf = process.env.UTF_AS_DIR ?? "../utf-as";
const json = process.env.JSON_PAYLOADS ?? "../json-as/assembly/__benches__/payloads";
const require = createRequire(import.meta.url);
const addonPath = resolve("build/utf-as-v-simdutf/simdutf.node");
const native = require(addonPath);
const engine = globalThis.Bun ? "jsc" : "v8";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const variants = new Map();
const profile = fullMasks ? "full-masks" : split ? "decoder-group-split" : groups ? "decoder-groups" : gates ? "decoder-gates" :
  supplementary ? "supplementary" : swarBmp ? "swar-bmp" : scalar ? "scalar-transcode" :
  two ? two.name : lengths ? "encode-lengths" : highMasks ? "encode-high-masks" : probes ? "encode-probes" : fields ? "encode-fields" :
  bmpStores ? bmpStores.id : bmpGroups ? "encode-bmp-groups" : encodeMasks ? "encode-masks" : bmp ? "encode-bmp" :
  sampled ? "encode-entry-sampled" : coldResume ? "encode-entry-resume-call" :
  resumed ? "encode-entry-resume" : wrapped ? "encode-entry-wrap" :
  leading ? "encode-entry-split" :
  hybrid ? "encode-hybrid" : current ? "default" : "optimized";
const baseline = fullMasks ? "full-mask-0" : leading ? "leading-default" : groups ? "group-single" : supplementary || gates ? "default" : scalar ? "scalar-control" :
  two ? "encode-two-control" : lengths ? "encode-lengths-0" : highMasks ? "encode-high-control" : probes ? "encode-probes-control" :
  fields ? "bmp-fields-control" : bmpStores ? "bmp-store-control" : bmp ? "bmp-control" : hybrid ? "optimized" : profile;
const files = [["stock utf-as", fullMasks ? "full-mask-stock.wasm" : "stock.wasm"],
  [scalar ? "SWAR utf-as" : "optimized utf-as", swarBmp ? "scalar-control.wasm" : `${baseline}-${engine}.wasm`]];
if (fullMasks) files.push(["Full mask reduction", `full-mask-1-${engine}.wasm`]);
if (scalar) files.push(["Packed SWAR", swarBmp ? "scalar-packed.wasm" : `scalar-packed-${engine}.wasm`]);
if (swarBmp) files.push(["Packed BMP", "scalar-bmp.wasm"]);
if (swarBmpEntry) files.push(["Packed BMP entry", "scalar-bmp-entry.wasm"]);
if (swarBmpHeading) files.push(["Packed BMP heading", "scalar-bmp-heading.wasm"]);
if (bmpStores) files.push(...bmpStores.profiles.map(([name, width, mode]) => [name, bmpStoreFile(width, mode, engine) + ".wasm"]));
else if (two) files.push(...two.modes.map(mode => [mode, `encode-two-${mode}-${engine}.wasm`]));
else if (lengths) files.push(["Two popcounts", `encode-lengths-popcount-${engine}.wasm`],
  ["Packed counts", `encode-lengths-packed-${engine}.wasm`]);
else if (highMasks) files.push(["Unsigned range", `encode-high-compare-${engine}.wasm`],
  ["High-bit shift", `encode-high-shift-${engine}.wasm`]);
else if (probes) files.push(["Lazy surrogate mask", `encode-probes-lazy-${engine}.wasm`],
  ["Reused ASCII mask", `encode-probes-reuse-${engine}.wasm`]);
else if (fields) files.push(["Handwritten fields", "bmp-fields-hand.wasm"], ["Automatic fields", `bmp-fields-auto-${engine}.wasm`]);
else if (bmp) files.push(["Handwritten BMP", "bmp-hand.wasm"], ["Automatic BMP", `bmp-auto-${engine}.wasm`]);
if (encodeMasks) files.push(["Handwritten mask", "bmp-mask-hand.wasm"], ["Automatic mask", `bmp-mask-${engine}.wasm`],
  ["Mask with BMP", `bmp-mask-pack-${engine}.wasm`]);
if (bmpGroups) files.push(["Previous default", `bmp-shipping-${engine}.wasm`],
  ["BMP pairs", `bmp-pair-${engine}.wasm`], ["BMP quads", `bmp-quad-${engine}.wasm`]);
if (encodeOnly && !bmp && !leading && !fullMasks)
  files.push(["SIMD code points", `encode-1-${engine}.wasm`], ["SIMD direct", `encode-direct-${engine}.wasm`]);
const leadingFiles = sampled ? [
  ["Resumed entry", `leading-entry-resume-${engine}.wasm`],
  ["Sampled entry", `leading-entry-sampled-${engine}.wasm`],
] : coldResume ? [
  ["Resumed entry", `leading-entry-resume-${engine}.wasm`],
  ["Outlined surrogate branch", `leading-entry-resume-call-${engine}.wasm`],
] : resumed ? [
  ["Wrapped entry", `leading-entry-wrap-${engine}.wasm`],
  ["Resumed entry", `leading-entry-resume-${engine}.wasm`],
] : wrapped ? [
  ["Mixed split entry", `leading-entry-mixed-${engine}.wasm`],
  ["Wrapped entry", `leading-entry-wrap-${engine}.wasm`],
] : [
  ["Inline entry", `leading-entry-${engine}.wasm`],
  ["Split entry", `leading-entry-split-${engine}.wasm`],
  ["Mixed split entry", `leading-entry-mixed-${engine}.wasm`],
];
if (leading) files.push(...leadingFiles);
if (includeEntry) files.push(["GP probe + SIMD", `encode-entry-${engine}.wasm`]);
if (hybrid) files.push(["SIMD + GP packing", `encode-hybrid-${engine}.wasm`],
  ["SIMD + GP multiply", `encode-hybrid-mul-${engine}.wasm`]);
if (supplementary) files.push(["SIMD code points", `supplementary-1-${engine}.wasm`],
  ["GP probe + SIMD", `supplementary-entry-${engine}.wasm`],
  ["Halfword dot + SIMD", `supplementary-fields-${engine}.wasm`]);
if (gates) files.push(["Continuation mask", `gate-mask-${engine}.wasm`],
  ["GP entry", `gate-entry-${engine}.wasm`], ["GP reentry", `gate-probe-${engine}.wasm`]);
if (groups) files.push(["Paired windows", `group-pair-${engine}.wasm`]);
if (split) files.push(["More GP lanes", `group-pair-mixed-${engine}.wasm`],
  ["Interleaved GP lanes", `group-pair-interleave-${engine}.wasm`]);
for (const [name, file] of files) {
  const module = readFileSync(join(root, file));
  const { instance } = await WebAssembly.instantiate(module, {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  variants.set(name, { api: instance.exports, sha256: hash(module) });
}
const metadata = {
  ...hostSnapshot(), arch: process.arch, order, profile, nativeBackend: native.backend,
  nativeSha256: hash(readFileSync(addonPath)),
  stockSha256: variants.get("stock utf-as").sha256,
  optimizedSha256: variants.get(scalar ? "SWAR utf-as" : "optimized utf-as").sha256,
  fullMaskSha256: variants.get("Full mask reduction")?.sha256,
  packedSwarSha256: variants.get("Packed SWAR")?.sha256,
  packedBmpSha256: variants.get("Packed BMP")?.sha256,
  packedBmpEntrySha256: variants.get("Packed BMP entry")?.sha256,
  packedBmpHeadingSha256: variants.get("Packed BMP heading")?.sha256,
  pointsSha256: variants.get("SIMD code points")?.sha256,
  directSha256: variants.get("SIMD direct")?.sha256,
  entrySha256: variants.get("GP probe + SIMD")?.sha256,
  leadingSha256: leading ? leadingFiles.map(([name]) => variants.get(name).sha256) : undefined,
  hybridSha256: variants.get("SIMD + GP packing")?.sha256,
  hybridMultiplySha256: variants.get("SIMD + GP multiply")?.sha256,
  halfwordSha256: variants.get("Halfword dot + SIMD")?.sha256,
  gateSha256: gates ? Object.fromEntries(files.slice(2).map(([name]) => [name, variants.get(name).sha256])) : undefined,
  groupSha256: variants.get("Paired windows")?.sha256,
  splitSha256: split ? files.slice(-2).map(([name]) => variants.get(name).sha256) : undefined,
  bmpSha256: bmp ? files.slice(2).map(([name]) => variants.get(name).sha256) : undefined,
};
const fixtures = new Map([
  ["ASCII", Buffer.from("The quick brown fox jumps over the lazy dog. ".repeat(456).slice(0, 20480))],
  ["Supplementary", Buffer.from("𐐷🎵🚀𠮷𝄞".repeat(1024))],
  ["Canada JSON", readFileSync(join(json, "canada.min.json"))],
  ["Twitter JSON", readFileSync(join(json, "twitter.min.json"))],
  ["Chinese HTML", readFileSync(join(utf, "assembly/__benches__/fixtures/simdutf/chinese.html"))],
]);
if (lengths && order === "check") {
  const alphabet = ["a", "é", "雪"];
  const blocks = [];
  for (let pattern = 0; pattern < 3 ** 8; pattern++) {
    let digits = pattern;
    let block = "";
    for (let lane = 0; lane < 8; lane++) {
      block += alphabet[digits % 3];
      digits = Math.floor(digits / 3);
    }
    blocks.push(block);
  }
  fixtures.set("Every eight-lane BMP width pattern", Buffer.from(blocks.join("") + "a".repeat(32)));
}
if (fullMasks && order === "check") {
  const codePoints = [];
  for (let base = 0x10000; base <= 0x10ffff; base += 2048) {
    codePoints.push(String.fromCodePoint(...Array.from({ length: 2048 }, (_, lane) => base + lane)));
  }
  fixtures.set("Every supplementary code point", Buffer.from(codePoints.join("")));
  for (let pairs = 1; pairs <= 8; pairs++) {
    fixtures.set(`BMP after ${pairs} pairs`, Buffer.from("🎵".repeat(pairs) + "雪" + "🚀".repeat(16)));
  }
}
if (decodeOnly || scalar || hybrid || leading) for (const [name, text] of lateRuns) fixtures.set(name, Buffer.from(text));
if (bmp || swarBmp) fixtures.set("Three-byte BMP", Buffer.from("世界漢字中文東京京都。".repeat(1024)));
if (bmpStores) fixtures.set("Three-byte after short ASCII", Buffer.from(bmpAfterHeading));
if (swarBmpEntry) fixtures.set("Three-byte after ASCII",
  Buffer.from("English heading. ".repeat(256) + "世界漢字中文東京京都。".repeat(1024)));
if (swarBmpHeading) fixtures.set("Three-byte after short ASCII",
  Buffer.from("Heading: " + "世界漢字中文東京京都。".repeat(1024)));
if (encodeMasks || fields || probes || lengths || highMasks || two || swarBmp || bmpStores) fixtures.set("Mixed BMP widths", Buffer.from("a世Жéb界ø語".repeat(1024)));
if (two) {
  const cyrillic = "ПриветмирЗдравствуй".repeat(1024);
  fixtures.set("Two-byte text", Buffer.from(cyrillic));
  fixtures.set("Two-byte after ASCII", Buffer.from("English heading. ".repeat(256) + cyrillic));
  fixtures.set("Russian HTML", readFileSync(join(utf, "assembly/__benches__/fixtures/simdutf/russian.html")));
}
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
for (const [fixture, utf8] of fixtures) {
  const text = decoder.decode(utf8);
  assert.deepEqual(Buffer.from(text), utf8);
  const utf16 = Buffer.from(text, "utf16le");
  for (const decode of decodeOnly ? [true] : encodeOnly ? [false] : [true, false]) {
    const input = decode ? utf8 : utf16;
    const expected = decode ? utf16 : utf8;
    const units = decode ? text.length : utf8.length;
    const count = Math.ceil((16 * 1024 * 1024) / input.length);
    const outputBytes = input.length * 2 + 32;
    const converters = [true, false].map(validate => {
      const output = Buffer.alloc(outputBytes);
      return {
        name: validate ? "simdutf validated" : "simdutf valid input",
        run: calls => native.run(input, output, calls, decode, validate),
        view: () => output,
      };
    });
    const allocated = [];
    for (const [name, { api }] of variants) {
      const outputStart = Math.ceil(input.length / 16) * 16;
      const src = api.__pin(api.__new(outputStart + outputBytes, 1));
      const dst = src + outputStart;
      allocated.push([api, src]);
      new Uint8Array(api.memory.buffer, src, input.length).set(input);
      const convert = decode ? api.decodeBatch : api.encodeBatch;
      converters.push({
        name,
        run: calls => convert(src, decode ? input.length : text.length, dst, calls),
        view: () => Buffer.from(api.memory.buffer, dst, outputBytes),
      });
    }
    if (order === "reverse") converters.reverse();
    let controlWithPadding;
    for (const { run, view, name } of converters) {
      view().fill(0x5a);
      assert.equal(run(1), units, name);
      assert.deepEqual(view().subarray(0, expected.length), expected, name);
      if (lengths && order === "check") {
        if (name === "optimized utf-as") controlWithPadding = Buffer.from(view());
        if (name === "Two popcounts" || name === "Packed counts")
          assert.deepEqual(view(), controlWithPadding, name + " including store padding");
      }
    }
    if (order !== "check") {
      const samples = new Map(converters.map(({ name }) => [name, []]));
      for (let round = -3; round < 9; ++round) {
        for (let index = 0; index < converters.length; ++index) {
          const { run, name } = converters[(index + round + converters.length) % converters.length];
          const start = performance.now();
          const total = run(count);
          const ms = performance.now() - start;
          assert.equal(total, count * units, name);
          if (round >= 0) samples.get(name).push(ms);
        }
      }
      for (const [name, ms] of samples) {
        console.log(JSON.stringify({
          ...metadata, name, fixture, direction: decode ? "UTF-8 to UTF-16" : "UTF-16 to UTF-8",
          inputSha256: hash(input), bytes: input.length, count, ms,
        }));
      }
    }
    for (const [api, src] of allocated) api.__unpin(src);
  }
}
if (order === "check") console.log(`Verified ${decodeOnly ? "decoding" : encodeOnly ? "encoding" : "both directions"} on ${fixtures.size} inputs and ${variants.size + 2} implementations in ${engine}.`);
