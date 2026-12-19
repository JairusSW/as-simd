import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import binaryen from "assemblyscript/binaryen";

const root = "build/pointwise-binary/targets";
const source = "corpora/pointwise-binary/index.ts";
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));
mkdirSync(root, { recursive: true });
const files = ["build/pointwise-binary/plain.wasm"];
function body(path, name) {
  const module = binaryen.readBinary(readFileSync(path));
  try {
    const func = binaryen.getExportInfo(module.getExport(name)).value;
    return binaryen.emitText(binaryen.getFunctionInfo(module.getFunction(func)).body);
  } finally { module.dispose(); }
}
for (const arch of ["arm64", "x64"]) for (const engine of ["v8", "jsc", "wago"]) {
  const paths = [];
  for (const profile of ["control", "auto", "word"]) {
    const path = `${root}/${arch}-${engine}-${profile}.wasm`;
    execFileSync("node_modules/.bin/asc", [source, "--config", "none", "--disable", "simd", "-O3",
      "--exportRuntime", "--transform", "./transform", "-o", path], {
      env: { ...env, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine,
        ...(profile === "control" ? { AS_SIMD_WORD_CURSOR_MAPS: "0" } :
          profile === "word" ? { AS_SIMD_WORD_CURSOR_MAPS: "word" } : {}) }, stdio: "inherit",
    });
    execFileSync("wasm-tools", ["validate", "--features", "all,-simd,-relaxed-simd", path]);
    paths.push(path);
    files.push(path);
  }
  for (const name of ["xor", "avgr_u16"]) {
    assert.notEqual(body(paths[0], name), body(paths[2], name), `${arch}/${engine}/${name}: word unchanged`);
    if (arch === "x64" || engine !== "wago")
      assert.equal(body(paths[1], name), body(paths[2], name), `${arch}/${engine}/${name}: auto mismatch`);
    else assert.equal(body(paths[1], name), body(paths[0], name), `${arch}/${engine}/${name}: prior changed`);
  }
  console.log(`${arch}/${engine}: ` + ["xor", "avgr_u16"].map(name =>
    `${name}=${body(paths[0], name) !== body(paths[1], name)}`).join(" "));
}
execFileSync(process.execPath, ["corpora/check.mjs", ...files], { stdio: "inherit" });
execFileSync(process.execPath, ["corpora/stream-order/traps.mjs", "--prime-heap",
  "--kernels=xor,avgr_u16", ...files], { stdio: "inherit" });
