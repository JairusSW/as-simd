import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { lateRuns } from "../late-runs.mjs";

const [arch, suite, inputs, receipts, prefix = "", ...variants] = process.argv.slice(2);
assert.ok(["wiki", "files", "text", "late"].includes(suite));
assert.ok(variants.length > 0);
const hash = data => createHash("sha256").update(data).digest("hex");
const moduleHash = (engine, name) =>
  hash(readFileSync(join(process.env.UTF_FIXED_ROOT ?? "build/utf-fixed-width", arch + "-" + engine, name + ".wasm")));
const baseline = process.env.UTF_FIXED_BASELINE ?? "control";
const decode = process.env.UTF_BENCH_ENCODE_ONLY !== "1";
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const receipt = name => join(receipts, prefix + name + ".jsonl");
const lines = name => {
  const path = receipt(name);
  const bytes = existsSync(path) ? readFileSync(path) : gunzipSync(readFileSync(path + ".gz"));
  return bytes.toString("utf8").trim().split("\n").map(JSON.parse);
};
const aliases = new Map([
  ["The quick brown fox jumps over the lazy dog. ", "ascii"],
  ["Здравствуй! 你好世界! 🎵🎶 Hello, mixed text. ", "mixed"],
  ["世界漢字中文東京京都。", "three-byte"],
  ["ПриветмирЗдравствуй", "two-byte"],
  ["Heading. Heading. 世界漢字中文東京京都。", "ascii-to-three"],
  ["é" + "ASCII text. ".repeat(4) + "文", "mixed-ascii-48"],
  ["é" + "ASCII text. ".repeat(9) + "文", "mixed-ascii-108"],
  ["𐐷🎵🚀𠮷𝄞", "supplementary"],
  ["a🎵é中𐐷b🚀ø好𝄞", "mixed-supplementary"],
]);
function utf8Data(name, repeats) {
  if (suite === "late") return Buffer.from(lateRuns.get(name));
  return suite === "text"
    ? Buffer.from(name.repeat(repeats))
    : readFileSync(join(inputs, name + (suite === "wiki" ? ".html" : ".min.json")));
}
function data(name, repeats) {
  const bytes = utf8Data(name, repeats);
  return decode ? bytes : Buffer.from(utf8.decode(bytes), "utf16le");
}
function median(samples) {
  assert.equal(samples.length, 9);
  assert.ok(samples.every(n => Number.isFinite(n) && n > 0));
  return samples.slice().sort((a, b) => a - b)[4];
}
function mean(a, b) {
  return Math.sqrt(a * b).toFixed(2);
}
for (const [engine, target] of [["node", "v8"], ["bun", "jsc"]]) {
  for (const variant of variants) {
    const stem = [engine, variant, suite].join("-");
    const [forward, reverse] = ["forward", "reverse"].map(order => lines(stem + "-" + order));
    for (const a of forward) {
      const b = reverse.find(row => row.seed === a.seed);
      assert.ok(a.decode === decode && b?.decode === decode);
      const bytes = data(a.seed, a.repeats);
      const hashes = [baseline, variant].map(name => moduleHash(target, name));
      for (const [i, row] of [a, b].entries()) {
        assert.equal(row.inputSha256, hash(bytes));
        assert.deepEqual(row.moduleSha256, i ? hashes.slice().reverse() : hashes);
        assert.equal(row.median, median(row.samples.map(([x, y]) => x / y)));
      }
      const [control, candidate] = [0, 1].map(i => mean(
        a.callsPerRound * bytes.length * 1000 / 1048576 / median(a.samples.map(pair => pair[i])),
        b.callsPerRound * bytes.length * 1000 / 1048576 / median(b.samples.map(pair => pair[1 - i])),
      ));
      console.log(engine, variant, aliases.get(a.seed) ?? a.seed, control, candidate);
    }
  }
}
const stem = suite === "wiki" ? "wago-plain-wiki" : "wago";
if (arch === "x64" || existsSync(receipt(stem + "-forward")) || existsSync(receipt(stem + "-forward") + ".gz")) {
  const [forward, reverse] = ["forward", "reverse"].map(order => lines(stem + "-" + order));
  for (const a of forward) {
    if (![baseline, ...variants].includes(a.variant)) continue;
    const name = [...aliases].find(([, alias]) => alias === a.input)?.[0] ?? a.input;
    if (suite === "text" && !aliases.has(name)) continue;
    if (suite === "files" && (aliases.has(name) || lateRuns.has(name))) continue;
    if (suite === "late" && !lateRuns.has(name)) continue;
    const b = reverse.find(row => row.input === a.input && row.variant === a.variant);
    const bytes = data(name, 1024);
    for (const [i, row] of [a, b].entries()) {
      assert.equal(row.order, i ? "reverse" : "forward");
      assert.equal(row.inputSha256, hash(bytes));
      assert.equal(row.moduleSha256, moduleHash("wago", row.variant));
      assert.equal(row.medianNS, median(row.samplesNS));
    }
    const rate = row => row.calls * bytes.length * 1e9 / 1048576 / row.medianNS;
    console.log("wago", a.variant, aliases.get(name) ?? name, mean(rate(a), rate(b)));
  }
}
