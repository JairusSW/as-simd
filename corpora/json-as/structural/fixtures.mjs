import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
for (const [name, text] of samples)
  writeFileSync(join(out, name + ".utf16le"), Buffer.from(text, "utf16le"));
