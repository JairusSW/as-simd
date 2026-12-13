import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const sweep = process.env.AS_SIMD_JSON_DIGIT_RUN_SWEEP;
const root = sweep === "probes" ? "build/json-digit-page-probes" : sweep === "pages" ? "build/json-digit-pages" :
  sweep === "1" ? "build/json-digit-streams" : "build/json-digits";
mkdirSync(root + "/input", { recursive: true });
const inputs = `${root}/upstream/assembly/__benches__/payloads`;
const fixtures = [
  ["canada", readFileSync(inputs + "/canada.min.json", "utf8").trim()],
  ["canada_pretty", readFileSync(inputs + "/canada.pretty.json", "utf8").trim()],
  ["poet", readFileSync(inputs + "/poet.min.json", "utf8").trim()],
  ["twitter", readFileSync(inputs + "/twitter.min.json", "utf8").trim()],
  ["mixed_numbers", "[" + Array.from({ length: 10000 }, (_, i) =>
    `${i % 147},-${i % 991}.${(String(i) + "314159265358979").slice(0, 15)}e-${i % 17}`).join(",") + "]"],
  ["long_numbers", "[" + Array.from({ length: 7000 }, (_, i) => `${i + 1}${"01234567891".repeat(8)}`).join(",") + "]"],
];
for (const [name, text] of fixtures) {
  JSON.parse(text);
  writeFileSync(`${root}/input/${name}.utf16le`, Buffer.from(text, "utf16le"));
}
