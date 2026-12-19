import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2] ?? "build/map-direct-index";
mkdirSync(root, { recursive: true });
const sourcePath = join(root, "chains.ts");
const original = readFileSync(new URL("./chains.ts", import.meta.url), "utf8");
const declaration = "    const offset = usize(i) << 4;\n";
assert.equal(original.split(declaration).length - 1, 11);
const direct = original.replaceAll(declaration, "").replace(/\boffset\b/g, "(usize(i) << 4)");
assert.equal(direct.includes("const offset"), false);

const digest = bytes => createHash("sha256").update(bytes).digest("hex");
for (const target of ["arm64", "x64"]) {
  for (const engine of ["v8", "jsc", "wago"]) {
    for (const mode of ["control", "auto"]) {
      const env = { ...process.env, AS_SIMD_TARGET: target, AS_SIMD_ENGINE: engine };
      if (mode === "control") env.AS_SIMD_WORD_MAP_FUSION = "0";
      else delete env.AS_SIMD_WORD_MAP_FUSION;
      const outputs = [];
      for (const [variant, source] of [["named", original], ["direct", direct]]) {
        writeFileSync(sourcePath, source);
        const wasm = join(root, `${target}-${engine}-${mode}-${variant}.wasm`);
        execFileSync("node_modules/.bin/asc", [sourcePath, "--config", "none", "--disable", "simd",
          "-O3", "--exportRuntime", "--use", "HANDWRITTEN=0", "--transform", "./transform", "-o", wasm],
        { env, stdio: "pipe" });
        outputs.push(readFileSync(wasm));
      }
      console.log(JSON.stringify({ target, engine, mode, sameWasm: outputs[0].equals(outputs[1]),
        namedBytes: outputs[0].length, directBytes: outputs[1].length,
        namedSha256: digest(outputs[0]), directSha256: digest(outputs[1]) }));
    }
  }
}
