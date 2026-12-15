import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bmpStoreProfiles, bmpStoreFile } from "./bmp-store-profiles.mjs";

const dir = process.env.UTF_WASM_DIR ?? "build/utf-as-v-simdutf";
const groups = process.argv.includes("--bmp-groups");
const stores = process.argv.includes("--bmp-stores");
const masks = groups || process.argv.includes("--masks");
const fields = process.argv.includes("--fields");
const probes = process.argv.includes("--probes");
const highMasks = process.argv.includes("--high-masks");
const names = stores ? ["v8", "jsc", "wago"].flatMap(engine => [`bmp-store-control-${engine}`,
  ...bmpStoreProfiles.map(([, width, mode]) => bmpStoreFile(width, mode, engine))])
  : highMasks ? ["stock", ...["v8", "jsc", "wago"].flatMap(engine =>
  ["control", "compare", "shift"].map(mode => `encode-high-${mode}-${engine}`))]
  : probes ? ["encode-probes-control-v8", ...["v8", "jsc", "wago"].flatMap(engine =>
  ["lazy", "reuse"].map(schedule => `encode-probes-${schedule}-${engine}`))]
  : fields ? ["bmp-fields-control-v8", "bmp-fields-auto-v8", "bmp-fields-auto-jsc", "bmp-fields-auto-wago"]
  : ["bmp-control-v8", "bmp-auto-v8"];
if (masks) names.push("bmp-mask-v8", "bmp-mask-pack-v8");
if (groups) {
  for (const engine of ["v8", "jsc", "wago"])
    names.push(`bmp-pair-${engine}`, `bmp-quad-${engine}`);
  names.push("bmp-quad-entry-v8");
}
const automatic = names.length;
if (!stores && !probes && !highMasks) names.push(fields ? "bmp-fields-hand" : "bmp-hand");
if (masks) names.push("bmp-mask-hand");
const variants = await Promise.all(names.map(async name => {
  const { instance } = await WebAssembly.instantiate(readFileSync(`${dir}/${name}.wasm`), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  instance.exports.memory.grow(2);
  return instance.exports;
}));

function compare(text, source, output, units = text.length, reference = undefined, manual = true) {
  const bytes = Buffer.from(text, "utf16le");
  const results = variants.slice(0, manual ? variants.length : automatic).map(api => {
    const page = Buffer.from(api.memory.buffer, api.memory.buffer.byteLength - 65536);
    page.fill(0xa5);
    if (source < page.length) bytes.copy(page, source);
    const base = api.memory.buffer.byteLength - page.length;
    let result;
    try {
      result = api.encodeBatch(base + source, units, base + output, 1);
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      result = "trap";
    }
    if (reference !== undefined) {
      assert.equal(result, reference.length);
      assert.deepEqual(page.subarray(output, output + result), reference);
    }
    return [result, page.slice()];
  });
  for (const result of results.slice(1)) assert.deepEqual(result, results[0], `units=${units} src=${source} dst=${output}`);
}

// Exercise every three-byte value outside the surrogate range, including
// noncharacters, with different positions in the homogeneous vector.
const bmp = [];
for (let unit = 0x800; unit <= 0xffff; unit++)
  if (unit < 0xd800 || unit >= 0xe000) bmp.push(String.fromCharCode(unit));
for (let start = 0; start < bmp.length; start += 1021) {
  const text = bmp.slice(start, start + 1021).join("").padEnd(32, "世");
  compare(text, 35, 4097, text.length, Buffer.from(text));
}
const shifted = "世界中文".repeat(24);
for (let prefix = 0; prefix < 17; prefix++) {
  const text = "a".repeat(prefix) + shifted + "Жé𐐷🚀" + shifted.slice(prefix);
  compare(text, 35, 4097, text.length, Buffer.from(text), false);
}
for (const [src, dst] of [[35, 35], [35, 40], [39, 35], [35, 65532], [35, 65516], [65536 - shifted.length * 2, 65],
  [65537 - shifted.length * 2, 65]]) {
  compare(shifted, src, dst);
}
for (const bad of ["\ud800", "\udfff"]) {
  const text = shifted + bad + shifted;
  compare(text, 35, 4097, text.length, undefined, false);
}
if (fields || probes || highMasks || stores) {
  const glyphs = ["a", "é", "世"];
  // Cover every ordering of UTF-8 widths in an eight-lane packing block.
  for (let start = 0; start < 3 ** 8; start += 128) {
    let text = "字";
    for (let pattern = start; pattern < Math.min(start + 128, 3 ** 8); ++pattern) {
      let code = pattern;
      for (let lane = 0; lane < 8; ++lane) {
        text += glyphs[code % 3];
        code = Math.floor(code / 3);
      }
    }
    compare(text, 35, 8193, text.length, Buffer.from(text), false);
  }
}
if (groups || stores) {
  const afterSupplementary = "🚀".repeat(80) + "世界".repeat(72);
  compare(afterSupplementary, 35, 4097, afterSupplementary.length, Buffer.from(afterSupplementary), false);
  for (let lane = 0; lane < 32; ++lane) {
    for (const seam of ["a", "é", "\u07ff", "\u0800", "\ud7ff", "\ue000", "🚀"]) {
      const text = "世".repeat(48 + lane) + seam + "界".repeat(73);
      compare(text, 35, 4097, text.length, Buffer.from(text), false);
    }
  }
  for (let units = 24; units <= 80; ++units) {
    const text = "世".repeat(units);
    compare(text, 35, 65536 - units * 3, units, Buffer.from(text));
    compare(text, 65536 - units * 2, 35, units, Buffer.from(text));
    compare(text, 35, 65535 - units * 3, units, Buffer.from(text));
  }
}
console.log("Three-byte BMP, mixed text, malformed input, overlap, and boundary checks passed.");
