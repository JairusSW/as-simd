import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import binaryen from "assemblyscript/binaryen";

const out = resolve("build/float-tuning-relocation-test");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
try {
  cpSync("assembly/float", out + "/float", { recursive: true });
  for (const part of ["buffers", "vector", "mx"]) {
    const path = `${out}/float/${part}.ts`;
    writeFileSync(
      path,
      `${readFileSync(path, "utf8")}\nexport function unrelatedProbe(x: i32): i32 { return x + 1; }\n`,
    );
  }
  const exports = ["decodeFloats", "encodeFloats", "convertFloat16BufferToFP8"];
  writeFileSync(
    out + "/original.ts",
    `export { ${exports.join(", ")} } from "../../assembly/float/buffers";\n`,
  );
  writeFileSync(
    out + "/relocated.ts",
    `export { ${exports.join(", ")} } from "./float/buffers";\n`,
  );
  const clean = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !name.startsWith("AS_SIMD_"),
    ),
  );
  const modules = new Map();
  for (const profile of ["original", "relocated", "disabled"]) {
    const wasm = `${out}/${profile}.wasm`;
    const entry = profile === "relocated" ? "relocated" : "original";
    const build = spawnSync(
      resolve("node_modules/.bin/asc"),
      [
        out + "/" + entry + ".ts",
        "--config",
        "none",
        "--enable",
        "simd",
        "-O3",
        "--exportRuntime",
        "--transform",
        resolve("transform"),
        "-o",
        wasm,
      ],
      {
        encoding: "utf8",
        env: {
          ...clean,
          AS_SIMD_TARGET: "x64",
          AS_SIMD_ENGINE: "wago",
          ...(profile === "disabled" && { AS_SIMD_HALF_E5M2_WORDS: "0" }),
        },
      },
    );
    assert.equal(build.status, 0, build.stderr);
    modules.set(profile, binaryen.readBinary(readFileSync(wasm)));
  }
  for (const name of exports) {
    const bodies = [];
    for (const module of modules.values()) {
      const functionName = binaryen.getExportInfo(module.getExport(name)).value;
      bodies.push(
        binaryen.emitText(
          binaryen.getFunctionInfo(module.getFunction(functionName)).body,
        ),
      );
    }
    assert.equal(bodies[0], bodies[1], `${name} changed after relocation`);
    if (name === "convertFloat16BufferToFP8")
      assert.notEqual(
        bodies[0],
        bodies[2],
        "the measured half-word schedule was not activated",
      );
  }
  for (const module of modules.values()) module.dispose();
  console.log(
    "Relocated float buffers with independent helpers retained the tuned Wasm bodies.",
  );
} finally {
  rmSync(out, { recursive: true, force: true });
}
