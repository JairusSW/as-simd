import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.env.UTF_WASM_DIR ?? "build/utf-as-v-simdutf";
const options = process.argv.slice(2);
const prefixes = ["prefix", "prefix-mixed"];
const inline = options.includes("--inline");
const publicEntry = options.includes("--public");
const wide = inline || publicEntry || options.includes("--wide");
const modes = publicEntry ? ["control", "prefix-wide", "prefix-mixed-wide", "public", "default"] :
  inline ? ["control", "prefix-wide", "prefix-mixed-wide", "inline", "inline-word"] :
  wide ? ["control", ...prefixes.flatMap(mode => [mode + "-deferred", mode + "-wide"])] :
  options.includes("--padding") ? ["control", ...prefixes, ...prefixes.map(mode => mode + "-deferred")] :
  options.includes("--prefix") ? ["control", ...prefixes] :
  ["control", "fields", "entry", "resume", "compact", ...prefixes];
const requested = options.filter(option => !["--prefix", "--padding", "--wide", "--inline", "--public"].includes(option));
const engines = requested.length ? requested : ["v8", "jsc", "wago"];
for (const engine of engines) {
  const apis = await Promise.all(modes.map(async mode => {
    const path = join(root, `encode-two-check-${mode}-${engine}.wasm`);
    const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
      env: { abort() { throw Error("AssemblyScript abort"); } },
    });
    api.memory.grow(1);
    return api;
  }));

  function compare(text, src = 1, dst = 8195, mutate = undefined, valid = true, mode = undefined, terminated = false) {
    const input = Buffer.from(text, "utf16le");
    const expected = valid ? Buffer.from(terminated ? text + "\0" : text) : undefined;
    let reference;
    for (const api of apis) {
      const memory = new Uint8Array(api.memory.buffer);
      const base = memory.length - 65536;
      const page = Buffer.from(api.memory.buffer, base);
      page.fill(0xaa);
      input.copy(page, src);
      const row = api.packingRow();
      const table = row - (0xaa << 5);
      const saved = mutate && memory.slice(table, table + 8192);
      if (mutate) mutate(memory, row);
      let result;
      try {
        result = mode === undefined ? api.encodeBatch(base + src, text.length, base + dst, 1) :
          api.encodeMode(base + src, text.length, base + dst, terminated, mode);
      } catch (error) {
        if (mode === 2) assert.match(String(error), /AssemblyScript abort/);
        else assert.ok(error instanceof WebAssembly.RuntimeError, String(error));
        result = "trap";
      }
      if (expected) {
        assert.equal(result, expected.length);
        assert.deepEqual(page.subarray(dst, dst + result), expected);
      }
      const actual = [result, page.slice()];
      if (reference) assert.deepEqual(actual, reference, `${engine} ${src} ${dst} ${text.length}`);
      else reference = actual;
      if (saved) memory.set(saved, table);
    }
  }

  const alphabet = Array.from({ length: 0x780 }, (_, i) => String.fromCharCode(i + 0x80)).join("");
  compare(alphabet);
  for (let prefix = 0; prefix < 17; prefix++) {
    compare("a".repeat(prefix) + alphabet + "世𐐷.");
    compare("世".repeat(prefix) + alphabet + "a");
  }
  // Every ASCII/two-byte lane pattern reaches the regular packing table.
  for (let start = 0; start < 256; start += 32) {
    let text = "";
    for (let pattern = start; pattern < start + 32; pattern++)
      for (let lane = 0; lane < 8; lane++) text += (pattern & (1 << lane)) ? "a" : "\u07ff";
    compare(text);
  }
  const run = alphabet.slice(0, 128);
  if (publicEntry) for (const terminated of [false, true]) {
    for (const mode of [0, 1, 2]) compare(run, 1, 8195, undefined, true, mode, terminated);
    compare(run + "\ud800", 1, 8195, undefined, true, 1, terminated);
    compare(run + "\ud800", 1, 8195, undefined, false, 2, terminated);
  }
  if (wide) for (const units of [35, 36, 37, 51, 52, 53, 67, 68, 69]) {
    compare(run.slice(0, units));
    compare(run.slice(0, units), 65536 - 2 * units, 1);
    compare(run.slice(0, units), 1, 65536 - 2 * units);
  }
  // A rejected tile must leave the suffix to the ordinary loop after any
  // valid 16-unit group. Exercise every lane in both pack implementations.
  for (let lane = wide ? 0 : 8; lane < (wide ? 32 : 16); ++lane) {
    for (const unit of [0, 0x7f, 0x80, 0x7ff, 0x800, 0x807f, 0xd800, 0xdfff, 0xffff]) {
      const at = 16 + lane;
      compare(run.slice(0, at) + String.fromCharCode(unit) + run.slice(at + 1),
        1, 8195, undefined, unit < 0xd800 || unit > 0xdfff);
    }
  }
  for (let units = 16; units < 65; ++units) {
    const prefix = alphabet.slice(0, units);
    compare(prefix + "a".repeat(64));
    compare(prefix + "\ud800" + run, 1, 8195, undefined, false);
  }
  for (const [src, dst] of [[1, 1], [1, 17], [17, 1], [1, 65517], [1, 65280], [1, 65279], [65279, 1], [65281, 1]])
    compare(run, src, dst, undefined, false);
  compare(run + "\ud800" + run, 1, 8195, undefined, false);
  compare(run, 1, 8195, (memory, row) => { memory[row] = 7; }, false);
  compare(run, 1, 8195, (memory, row) => { memory[row + 1] = 2; }, false);
  compare(run, 1, 8195, (memory, row) => { memory[row + 12] = 0; }, false);
  compare(run + "世".repeat(7) + "é" + run, 1, 8195, (memory, row) => {
    memory[row - (0xaa << 5) + (0x80 << 5)] = 255;
  }, false);

  // A destination immediately before the live row can overwrite it during
  // the first store. Later stock iterations must see the overwritten row.
  let overlap;
  for (const api of apis) {
    const memory = new Uint8Array(api.memory.buffer);
    const source = memory.length - 512;
    const row = api.packingRow();
    const destination = row - 8;
    const end = row + 2048;
    const saved = memory.slice(destination, end);
    memory.set(Buffer.from("ƀ".repeat(72), "utf16le"), source);
    const result = api.encodeBatch(source, 72, destination, 1);
    const snapshot = [result, memory.slice(destination, end)];
    if (overlap) assert.deepEqual(snapshot, overlap, `${engine} live row overlap`);
    else overlap = snapshot;
    memory.set(saved, destination);
  }
  console.log(`${engine} passed all two-byte values, mixed widths, live table edits, overlap and page edges.`);
}
