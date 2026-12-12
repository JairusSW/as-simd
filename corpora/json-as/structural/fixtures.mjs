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
for (const [name, text] of samples)
  writeFileSync(join(out, name + ".utf16le"), Buffer.from(text, "utf16le"));
