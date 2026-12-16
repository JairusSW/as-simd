import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [arch, action = "build"] = process.argv.slice(2);
assert.ok(arch === "arm64" || arch === "x64");
assert.ok(action === "build" || action === "verify-profile");
const out = "build/word-cursor-layout/" + arch;
const asc = "node_modules/.bin/asc";
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !key.startsWith("AS_SIMD_") && key !== "WAGO_PLUGINS"));
const run = (command, args, settings = {}) => execFileSync(command, args, {
  env: { ...env, ...settings }, stdio: "inherit",
});
function bodies(bytes) {
  const module = b.readBinary(bytes);
  try {
    const functions = {};
    for (let i = 0; i < module.getNumExports(); i++) {
      const { name, kind, value } = b.getExportInfo(module.getExportByIndex(i));
      if (kind === b.ExternalFunction && !name.startsWith("__"))
        functions[name] = b.emitText(b.getFunctionInfo(module.getFunction(value)).body);
    }
    assert.equal(Object.keys(functions).length, 24);
    return functions;
  } finally {
    module.dispose();
  }
}

const manifest = { arch, engines: {} };
for (const engine of ["v8", "jsc", "wago"]) {
  const dir = out + "/" + engine;
  mkdirSync(dir, { recursive: true });
  const sha256 = {}, code = {};
  const candidates = ["forward", "end", "relative"];
  const profiles = action === "build" ? ["plain", "hand", "control", ...candidates] : ["selected"];
  const wasm = (name) => dir + "/" + name + ".wasm";
  for (const profile of profiles) {
    const swar = profile !== "plain" && profile !== "hand";
    const source = profile === "hand" ? "handwritten" : "applications";
    const file = wasm(profile);
    const settings = swar ? {
      AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine,
      ...(profile !== "selected" ? { AS_SIMD_WORD_CURSOR_LAYOUT: profile === "control" ? "0" : profile } : {}),
      // Qualify identical stream families together on AMD64, where these
      // helpers are normally selected by narrower operation profiles.
      ...(arch === "x64" ? {
        AS_SIMD_WORD_UNARY_STREAM: "4", AS_SIMD_WORD_FLOAT_STREAM: "4", AS_SIMD_WORD_REVERSE_STREAM: "8",
        AS_SIMD_WORD_CURSOR_ARITHMETIC: "all", AS_SIMD_WORD_SAT_STREAM: "bound",
      } : {}),
    } : {};
    run(asc, [
      "corpora/" + source + "/index.ts", "--config", "none", swar ? "--disable" : "--enable", "simd",
      "--exportRuntime", "-O3", ...(swar ? ["--transform", "./transform"] : []), "-o", file,
    ], settings);
    const bytes = readFileSync(file);
    sha256[profile] = createHash("sha256").update(bytes).digest("hex");
    if (swar) {
      run("wasm-tools", ["validate", "--features", "all,-simd,-relaxed-simd", file]);
      code[profile] = bodies(bytes);
    }
  }
  if (action === "verify-profile") {
    const control = readFileSync(wasm("control"));
    if (engine === "wago" && arch === "arm64") {
      const expected = bodies(control), end = bodies(readFileSync(wasm("end")));
      for (const name of ["pcmMix", "raidParity", "vectorGain", "vectorBias"]) expected[name] = end[name];
      assert.deepEqual(code.selected, expected);
    } else {
      assert.deepEqual(readFileSync(wasm("selected")), control, engine);
    }
    run(process.execPath, ["corpora/check.mjs", wasm("plain"), wasm("selected")]);
    run(process.execPath, ["corpora/stream-order/traps.mjs", wasm("plain"), wasm("selected")]);
    continue;
  }
  const changed = {};
  for (const profile of candidates) {
    assert.deepEqual(Object.keys(code[profile]), Object.keys(code.control));
    changed[profile] = Object.keys(code.control).filter(name => code.control[name] !== code[profile][name]);
    assert.ok(changed[profile].length, engine + "/" + profile);
  }
  run(process.execPath, ["corpora/check.mjs", ...profiles.map(wasm)]);
  run(process.execPath, ["corpora/stream-order/traps.mjs", ...["plain", "control", ...candidates].map(wasm)]);
  manifest.engines[engine] = { sha256, changed };
}
if (action === "verify-profile") process.exit(0);
manifest.asc = execFileSync(asc, ["--version"], { encoding: "utf8" }).trim();
manifest.commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
writeFileSync(out + "/manifest.json", JSON.stringify(manifest, null, 2) + "\n");
