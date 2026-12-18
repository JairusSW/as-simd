import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

const [arch, modeFlag] = process.argv.slice(2);
assert.ok(arch === "arm64" || arch === "x64");
const bulk = modeFlag === "--bulk" || modeFlag === "--tiles";
assert.ok(!modeFlag || bulk);
const dir = process.env.COPY_RUNS_DIR ?? "build/clean-copy-runs";
const out = dir + "/" + arch;
mkdirSync(out, { recursive: true });
mkdirSync(dir + "/input", { recursive: true });
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
for (const mode of bulk ? modeFlag === "--tiles" ? ["packed", "bulk", "tiled"] : ["packed", "bulk"] : ["native", "polyfill", "packed"]) {
  const flags = mode === "native" ? ["--enable", "simd"] : ["--transform", "./transform"];
  if (bulk) flags.push("--enable", "bulk-memory");
  execFileSync("node_modules/.bin/asc", ["corpora/first-match/copy-runs.ts", "--config", "none", "-O3",
    "--exportRuntime", ...flags, "-o", out + "/" + mode + ".wasm"], {
    stdio: "inherit", env: {
      ...env, AS_SIMD_TARGET: arch, AS_SIMD_OPTIMIZE: mode === "polyfill" ? "0" : "1",
      AS_SIMD_JSON_STRING_WORDS: "escape-tiered",
      AS_SIMD_WORD_COPY_BULK: mode === "bulk" ? "1" : mode === "tiled" ? "tiled" : "0",
    },
  });
}
const manifest = [];
for (const [pattern, kernel, fill] of [
  ["unicode", "copyRecordsBatch", i => i % 3 ? 0x4e00 + i % 500 : 65 + i % 16],
  ["ascii", "copyLowRecordsBatch", i => 65 + i % 16],
]) {
  for (const units of [65536, 1048576]) {
    const input = Buffer.alloc(units * 2);
    for (let i = 0; i < units / 2; i++) input.writeUInt16LE(fill(i), 2 * i);
    const name = `${pattern}-${units}`;
    const file = name + ".bin";
    writeFileSync(dir + "/input/" + file, input);
    manifest.push({
      name, dir: "", file, kernel, units, want: units, length: input.length,
      sha256: createHash("sha256").update(input).digest("hex"),
    });
    if (bulk && units === 1048576) {
      const cut = units / 2;
      const hit = name + "-hit";
      input.writeUInt16LE(1, cut);
      writeFileSync(dir + "/input/" + hit + ".bin", input);
      manifest.push({
        name: hit, dir: "", file: hit + ".bin", kernel, units, want: cut, length: input.length,
        sha256: createHash("sha256").update(input).digest("hex"),
      });
    }
  }
}
writeFileSync(dir + "/input/manifest.json", JSON.stringify(manifest, null, 2) + "\n");
