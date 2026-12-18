import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import binaryen from "assemblyscript/binaryen";

const arch = process.argv[2] ?? "arm64";
assert.ok(arch === "arm64" || arch === "x64");
const root = `build/general-permutations/${arch}`;
const source = "corpora/byte-permutations/general-streams.ts";
const kernels = ["pixelThreeCycle", "rotateWordBytes", "swapWordEndpoints"];
const asc = "node_modules/.bin/asc";

function body(path, name) {
  const module = binaryen.readBinary(readFileSync(path));
  try {
    const func = binaryen.getExportInfo(module.getExport(name)).value;
    return binaryen.emitText(binaryen.getFunctionInfo(module.getFunction(func)).body);
  } finally {
    module.dispose();
  }
}

for (const engine of ["v8", "jsc", "wago"]) {
  const dir = `${root}/${engine}`;
  mkdirSync(dir, { recursive: true });
  for (const profile of ["plain", "control", "auto"]) {
    const path = `${dir}/${profile}.wasm`;
    const env = { ...process.env, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine };
    if (profile === "control") env.AS_SIMD_WORD_PERMUTE_STREAM = "0";
    else delete env.AS_SIMD_WORD_PERMUTE_STREAM;
    execFileSync(asc, [source, "--config", "none", profile === "plain" ? "--enable" : "--disable",
      "simd", "-O3", "--exportRuntime", ...(profile === "plain" ? [] : ["--transform", "./transform"]),
      "-o", path], { env, stdio: "inherit" });
    if (profile !== "plain") execFileSync("wasm-tools", ["validate", "--features", "all,-simd,-relaxed-simd", path]);
  }
  for (const kernel of kernels) {
    const changed = body(`${dir}/auto.wasm`, kernel) !== body(`${dir}/control.wasm`, kernel);
    assert.equal(changed, (engine !== "wago" || arch === "x64") && kernel !== "rotateWordBytes", `${engine}/${kernel}`);
  }
  execFileSync(process.execPath, ["corpora/check.mjs", ...["plain", "control", "auto"].map(p => `${dir}/${p}.wasm`)],
    { stdio: "inherit" });
  execFileSync(process.execPath, ["corpora/stream-order/traps.mjs", "--kernels=" + kernels.join(","),
    ...["plain", "control", "auto"].map(p => `${dir}/${p}.wasm`)], { stdio: "inherit" });
}
