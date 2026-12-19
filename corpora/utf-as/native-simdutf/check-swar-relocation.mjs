import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import binaryen from "assemblyscript/binaryen";

const out = resolve("build/utf-swar-relocation");
const fixture = resolve("corpora/utf-as/native-simdutf/swar-proof");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
try {
  const scalar = readFileSync(`${fixture}/utf8.ts`, "utf8");
  const packed = readFileSync(`${fixture}/utf8_swar.ts`, "utf8");
  for (const profile of ["original", "relocated"]) {
    const dir = `${out}/${profile}`;
    mkdirSync(dir);
    const changed = profile === "relocated";
    writeFileSync(`${dir}/${changed ? "scalar-codec" : "utf8"}.ts`, scalar);
    writeFileSync(
      `${dir}/${changed ? "packed-transcode" : "utf8_swar"}.ts`,
      changed
        ? packed.replace('from "./utf8"', 'from "./scalar-codec"')
        : packed,
    );
    writeFileSync(
      `${dir}/entry.ts`,
      `export { utf8_to_utf16le_swar, utf16le_to_utf8_swar } from "./${changed ? "packed-transcode" : "utf8_swar"}";\n`,
    );
  }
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
        "--disable",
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
          ...(profile === "disabled"
            ? { AS_SIMD_UTF_SWAR_TRANSCODE: "0" }
            : {}),
        },
      },
    );
    assert.equal(build.status, 0, build.stderr);
    modules.set(profile, readFileSync(wasm));
  }
  function body(bytes, name) {
    const module = binaryen.readBinary(bytes);
    try {
      const target = binaryen.getExportInfo(module.getExport(name)).value;
      return binaryen.emitText(
        binaryen.getFunctionInfo(module.getFunction(target)).body,
      );
    } finally {
      module.dispose();
    }
  }
  for (const name of ["utf8_to_utf16le_swar", "utf16le_to_utf8_swar"]) {
    assert.equal(
      body(modules.get("original"), name),
      body(modules.get("relocated"), name),
    );
    assert.notEqual(
      body(modules.get("original"), name),
      body(modules.get("disabled"), name),
    );
  }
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
    const base = api.memory.grow(1) * 65536;
    instances.push({ api, base });
  }
  for (const value of [
    "",
    "hello",
    "héllo",
    "世界",
    "𐀀😀",
    "a".repeat(80) + "𐀀",
    "\ud800",
    "\udc00",
  ]) {
    for (const decode of [true, false]) {
      const input = Buffer.from(value, decode ? "utf8" : "utf16le");
      for (const [src, dst] of [
        [3, 4097],
        [19, 21],
        [65536 - input.length, 1027],
      ]) {
        const snapshots = instances.map(({ api, base }) => {
          const page = new Uint8Array(api.memory.buffer, base, 65536);
          page.fill(0x5a);
          page.set(input, src);
          let result;
          try {
            result = decode
              ? api.utf8_to_utf16le_swar(base + src, input.length, base + dst)
              : api.utf16le_to_utf8_swar(
                  base + src,
                  input.length / 2,
                  base + dst,
                );
          } catch (error) {
            assert.ok(error instanceof WebAssembly.RuntimeError);
            result = "trap";
          }
          return [result, page.slice()];
        });
        for (const snapshot of snapshots.slice(1))
          assert.deepEqual(
            snapshot,
            snapshots[0],
            `${decode ? "decode" : "encode"} ${value} ${src} ${dst}`,
          );
      }
    }
  }
  console.log(
    "Renamed UTF modules retained default packed bodies, outputs, overlap, and traps.",
  );
} finally {
  rmSync(out, { recursive: true, force: true });
}
