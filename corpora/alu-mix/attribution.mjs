import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const root = "build/corpora/mix-attribution";
const reference = new Map(
  readFileSync("corpora/results/hub-current-x64-node-native-forward.jsonl", "utf8")
    .trim().split("\n").map(JSON.parse).map(row => [row.name, row.moduleSha256[1]]),
);
assert.equal(reference.size, 24);
const sources = [
  ["applications/index", [...reference.keys()]],
  ["alu-mix/automatic", ["finalize64", "fourFinalizers", "xorshift64", "fourXorshifts"]],
  ["alu-mix/automatic-packed", ["fieldDouble", "fourFieldDoubles", "countByteBits"]],
];
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !key.startsWith("AS_SIMD_") && key !== "WAGO_PLUGINS"));
for (const [source, names] of sources) {
  for (const name of names) {
    const dir = root + "/" + name;
    mkdirSync(dir, { recursive: true });
    const entry = dir + "/entry.ts";
    writeFileSync(entry, `export { ${name} } from "../../../../corpora/${source}";\n`);
    const hashes = [];
    const files = [];
    for (const label of ["off", "default"]) {
      const file = dir + "/" + label + ".wasm";
      execFileSync("node_modules/.bin/asc", [entry, "--config", "none", "--enable", "simd",
        "-O3", "--transform", "./transform", "-o", file], {
        env: { ...env, AS_SIMD_TARGET: "x64", ...(label === "off" ? { AS_SIMD_MIXED_LANES: "0" } : {}) },
      });
      files.push(file);
      hashes.push(createHash("sha256").update(readFileSync(file)).digest("hex"));
    }
    execFileSync(process.execPath, ["corpora/check.mjs", ...files]);
    if (reference.has(name)) assert.equal(hashes[1], reference.get(name), name + " cohort hash");
    console.log(JSON.stringify({ source, name, off: hashes[0], default: hashes[1] }));
  }
}
