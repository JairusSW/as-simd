import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import binaryen from "assemblyscript/binaryen";

const out = resolve("build/blake-relocated-batch");
const archive = resolve(
  "corpora/blake3/columns/pinned-blake-as-1b4ce1f7.tar.gz",
);
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/original`, { recursive: true });
try {
  execFileSync("tar", ["-xf", archive, "-C", `${out}/original`]);
  mkdirSync(`${out}/relocated`, { recursive: true });
  cpSync(`${out}/original/assembly`, `${out}/relocated/assembly`, {
    recursive: true,
  });
  renameSync(
    `${out}/relocated/assembly/blake3/hasher_simd.ts`,
    `${out}/relocated/assembly/blake3/renamed_hasher.ts`,
  );
  writeFileSync(
    `${out}/original/entry.ts`,
    'export { hashSimdScratch } from "./assembly/blake3/hasher_simd";\n',
  );
  writeFileSync(
    `${out}/relocated/entry.ts`,
    'export { hashSimdScratch } from "./assembly/blake3/renamed_hasher";\n',
  );
  const clean = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !name.startsWith("AS_SIMD_"),
    ),
  );
  const modules = new Map();
  for (const profile of ["original", "relocated", "disabled"]) {
    const entry = profile === "relocated" ? "relocated" : "original";
    const wasm = `${out}/${profile}.wasm`;
    const build = spawnSync(
      resolve("node_modules/.bin/asc"),
      [
        `${out}/${entry}/entry.ts`,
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
          AS_SIMD_TARGET: "arm64",
          AS_SIMD_ENGINE: "wago",
          ...(profile === "disabled" ? { AS_SIMD_BLAKE_BATCH: "0" } : {}),
        },
      },
    );
    assert.equal(build.status, 0, build.stderr);
    modules.set(profile, readFileSync(wasm));
  }

  function body(bytes) {
    const module = binaryen.readBinary(bytes);
    try {
      const name = binaryen.getExportInfo(
        module.getExport("hashSimdScratch"),
      ).value;
      return binaryen.emitText(
        binaryen.getFunctionInfo(module.getFunction(name)).body,
      );
    } finally {
      module.dispose();
    }
  }
  assert.equal(body(modules.get("original")), body(modules.get("relocated")));
  assert.notEqual(body(modules.get("original")), body(modules.get("disabled")));

  const instances = [];
  for (const bytes of modules.values()) {
    const {
      instance: { exports: api },
    } = await WebAssembly.instantiate(bytes, {
      env: {
        abort() {
          throw Error("AssemblyScript abort");
        },
      },
    });
    const base = api.memory.grow(2) * 65536;
    instances.push({ api, base });
  }
  for (const length of [
    0, 1, 63, 64, 65, 1023, 1024, 2048, 4097, 8192, 16384,
  ]) {
    for (const [inputOffset, outputOffset] of [
      [32, 32768],
      [32768, 32800],
      [131072 - 1, 32768],
    ]) {
      const results = instances.map(({ api, base }) => {
        const view = new Uint8Array(api.memory.buffer);
        const input = base + inputOffset;
        const output = base + outputOffset;
        for (let i = 0; i < Math.min(length, view.length - input); i++)
          view[input + i] = (i * 73 + (i >> 3)) & 255;
        view.fill(0xa5, output, output + 32);
        let trapped = false;
        try {
          api.hashSimdScratch(input, length, output);
        } catch (error) {
          assert.ok(error instanceof WebAssembly.RuntimeError);
          trapped = true;
        }
        return [trapped, view.slice(output, output + 32)];
      });
      for (const result of results.slice(1))
        assert.deepEqual(
          result,
          results[0],
          `length ${length}, input ${inputOffset}, output ${outputOffset}`,
        );
    }
  }
  console.log(
    "Relocated BLAKE batch preserved tuned Wasm, digests, and trap outcomes.",
  );
} finally {
  rmSync(out, { recursive: true, force: true });
}
