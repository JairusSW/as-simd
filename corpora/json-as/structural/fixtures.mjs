import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

const out = process.argv[2] ?? "build/json-structural/input";
const payloads = process.argv[3] ?? "build/json-structural/upstream/assembly/__benches__/payloads";
mkdirSync(out, { recursive: true });
const samples = [
  ["escapes", JSON.stringify(Array.from({ length: 900 }, (_, i) =>
    [i, 'A quote " and backslashes \\'.repeat(i % 4 + 1), { nested: { value: "[{}]" } }]))],
  ["brackets", JSON.stringify(Array.from({ length: 6000 }, (_, i) => [i, [i + 1, i * 2], []]))],
  ...["canada", "citm_catalog", "twitter"].map(name => [
    name, new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(join(payloads, name + ".min.json"))).trim(),
  ]),
];
if (["prefix", "prefix-select"].includes(process.env.JSON_STRUCTURAL_SWEEP)) {
  for (const [name, text] of samples.slice(2)) {
    // The pinned inputs are valid JSON. Consume a whole quoted token so
    // brackets inside escaped strings cannot appear as structural events.
    const stack = [];
    const children = [];
    for (const token of text.matchAll(/"(?:\\[\s\S]|[^"\\])*"|[{}\[\]]/g)) {
      const kind = token[0][0];
      if (kind === "{" || kind === "[") stack.push(token.index);
      if (kind === "}" || kind === "]") {
        const start = stack.pop();
        if (stack.length) children.push([2 * start, 2 * (token.index + 1)]);
      }
    }
    children.sort((a, b) => a[0] - b[0]);
    if (stack.length) throw new Error("Unbalanced composite fixture " + name);
    const document = Buffer.from(text, "utf16le");
    for (const [suffix, ranges] of [
      ["children", children],
      ["short_children", children.filter(([start, end]) => end - start <= 128)],
    ]) {
      const count = Math.min(2048, ranges.length);
      if (!count) throw new Error("Empty composite fixture " + name + "_" + suffix);
      const requests = Buffer.alloc(8 + count * 8);
      let total = 0;
      for (let i = 0; i < count; ++i) {
        const [start, end] = ranges[Math.floor(i * ranges.length / count)];
        requests.writeUInt32LE(start, 8 + 4 * i);
        requests.writeUInt32LE(end, 8 + 4 * (count + i));
        total += end - start;
      }
      requests.writeUInt32LE(count);
      requests.writeUInt32LE(total, 4);
      writeFileSync(join(out, name + "_" + suffix + ".bin"), Buffer.concat([requests, document]));
    }
  }
}
if (process.env.JSON_STRUCTURAL_SWEEP === "late-events") {
  samples.push(["long_strings", JSON.stringify(Array.from({ length: 700 }, (_, i) =>
    ["Text with [brackets] for row " + i + " 世界. ".repeat(3).repeat(i % 10 + 1), null]))]);
}
if (["half", "half-tail"].includes(process.env.JSON_STRUCTURAL_SWEEP)) {
  // Re-serialize one composite per source, small enough
  // to bypass the original 64-unit loop and large enough for the new loop.
  function child(value) {
    if (value === null || typeof value !== "object") return;
    const text = JSON.stringify(value);
    if (text.length >= 33 && text.length <= 64) return text;
    for (const item of Object.values(value)) {
      const result = child(item);
      if (result) return result;
    }
  }
  const sources = process.env.JSON_STRUCTURAL_SWEEP === "half-tail"
    ? ["canada", "citm_catalog", "twitter"] : ["twitter"];
  for (const source of sources) {
    const text = samples.find(([name]) => name === source)[1];
    const short = child(JSON.parse(text));
    if (!short) throw new Error("Missing short composite in pinned " + source + " fixture");
    samples.push([source + "_child", short]);
  }
}
const scanFixtures = [];
for (const [name, text] of samples) {
  const file = name + ".utf16le";
  const bytes = Buffer.from(text, "utf16le");
  writeFileSync(join(out, file), bytes);
  if (process.env.JSON_STRUCTURAL_SWEEP === "lane-equality") {
    const length = bytes.length;
    scanFixtures.push({ name, dir: "scan", file, kernel: "scanBytes", length, units: length, want: length,
      sha256: createHash("sha256").update(bytes).digest("hex") });
  }
}
if (scanFixtures.length) writeFileSync(join(out, "manifest.json"), JSON.stringify(scanFixtures, null, 2) + "\n");
