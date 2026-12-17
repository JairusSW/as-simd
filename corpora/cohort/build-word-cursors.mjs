import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [arch, action = "build", suite = "layout"] = process.argv.slice(2);
assert.ok(arch === "arm64" || arch === "x64");
assert.ok(action === "build" || action === "verify-profile");
assert.ok(suite === "layout" || suite === "maps");
const maps = suite === "maps";
const out = "build/word-cursor-" + suite + "/" + arch;
const cursorMaps = ["bitmapDifference", "lumaBlend", "pcmResidual", "raidParity"];
const selectedMaps = cursorMaps.filter(name => name !== "lumaBlend");
const asc = "node_modules/.bin/asc";
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !key.startsWith("AS_SIMD_") && key !== "WAGO_PLUGINS"));
const run = (command, args, settings = {}) => execFileSync(command, args, {
  env: { ...env, ...settings }, stdio: "inherit",
});
function bodies(bytes, profile) {
  const module = b.readBinary(bytes);
  try {
    if (maps) {
      module.setFeatures(b.Features.All & ~(b.Features.SIMD128 | b.Features.RelaxedSIMD));
      assert.ok(module.validate(), "expected a valid SIMD-free cursor module");
    }
    const functions = {};
    for (let i = 0; i < module.getNumExports(); i++) {
      const { name, kind, value } = b.getExportInfo(module.getExportByIndex(i));
      if (kind !== b.ExternalFunction || name.startsWith("__")) continue;
      const emit = name => b.emitText(b.getFunctionInfo(module.getFunction(name)).body);
      const body = emit(value);
      const checkCursor = profile === "word" || profile === "tile" ? cursorMaps.includes(name) :
        profile === "selected" && arch === "x64" && selectedMaps.includes(name);
      if (maps && checkCursor) {
        const called = [...body.matchAll(/\(call \$([^\s)]+)/g)].map(([, target]) => emit(target));
        const stores = profile === "tile" ? 4 : 8;
        assert.ok([body, ...called].some(text => text.includes("(memory.size") &&
          (text.match(/\(i64.store\b/g) ?? []).length >= stores), `${profile}/${name} is missing the checked cursor loop`);
      }
      functions[name] = body;
    }
    assert.equal(Object.keys(functions).length, 24);
    return functions;
  } finally {
    module.dispose();
  }
}

// Binaryen assigns fresh IDs when adding stream helpers or eliminating scratch globals.
function normalizeIds(body) {
  const ids = new Map();
  return body.replace(/\((global\.get|global\.set|call) (\$[^\s)]+)/g, (_, op, id) => {
    const kind = op === "call" ? "function" : "global";
    const key = kind + id;
    if (!ids.has(key)) ids.set(key, ids.size);
    return "(" + op + " $" + kind + ids.get(key);
  });
}

const manifest = { arch, engines: {} };
for (const engine of ["v8", "jsc", "wago"]) {
  const dir = out + "/" + engine;
  mkdirSync(dir, { recursive: true });
  const sha256 = {}, code = {};
  const candidates = maps ? ["word", "tile"] : ["forward", "end", "relative"];
  const profiles = action === "build" ? ["plain", "hand", "control", ...candidates] : ["selected"];
  const wasm = (name) => dir + "/" + name + ".wasm";
  for (const profile of profiles) {
    const swar = profile !== "plain" && profile !== "hand";
    const source = profile === "hand" ? "handwritten" : "applications";
    const file = wasm(profile);
    const settings = swar ? {
      AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine,
      ...(profile === "selected" ? {} : maps ? { AS_SIMD_WORD_CURSOR_MAPS: profile === "control" ? "0" : profile } :
        { AS_SIMD_WORD_CURSOR_LAYOUT: profile === "control" ? "0" : profile }),
      // Qualify identical stream families together on AMD64, where these
      // helpers are normally selected by narrower operation profiles.
      ...(arch === "x64" && !maps ? {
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
      if (!maps) run("wasm-tools", ["validate", "--features", "all,-simd,-relaxed-simd", file]);
      code[profile] = bodies(bytes, profile);
    }
  }
  if (action === "verify-profile") {
    const control = readFileSync(wasm("control"));
    if (!maps && engine === "wago" && arch === "arm64") {
      const expected = bodies(control), end = bodies(readFileSync(wasm("end")));
      for (const name of ["pcmMix", "raidParity", "vectorGain", "vectorBias"]) expected[name] = end[name];
      assert.deepEqual(code.selected, expected);
    } else if (maps && arch === "x64") {
      const word = bodies(readFileSync(wasm("word")), "word");
      const previous = bodies(control, "control");
      for (const name of selectedMaps) {
        assert.equal(normalizeIds(code.selected[name]), normalizeIds(word[name]), engine + "/" + name);
      }
      assert.equal(normalizeIds(code.selected.lumaBlend), normalizeIds(previous.lumaBlend), engine + "/lumaBlend");
    } else {
      assert.deepEqual(readFileSync(wasm("selected")), control, engine);
    }
    run(process.execPath, ["corpora/check.mjs", wasm("plain"), wasm("selected")]);
    run(process.execPath, ["corpora/stream-order/traps.mjs", ...(maps ? ["--large-groups"] : []), wasm("plain"), wasm("selected")]);
    continue;
  }
  const changed = {};
  for (const profile of candidates) {
    assert.deepEqual(Object.keys(code[profile]), Object.keys(code.control));
    changed[profile] = Object.keys(code.control).filter(name => code.control[name] !== code[profile][name]);
    if (maps) {
      for (const name of cursorMaps)
        assert.ok(changed[profile].includes(name), `${engine}/${profile} did not change ${name}`);
    } else assert.ok(changed[profile].length, engine + "/" + profile);
  }
  run(process.execPath, ["corpora/check.mjs", ...profiles.map(wasm)]);
  run(process.execPath, ["corpora/stream-order/traps.mjs", ...(maps ? ["--large-groups"] : []),
    ...["plain", "control", ...candidates].map(wasm)]);
  manifest.engines[engine] = { sha256, changed };
}
if (action === "verify-profile") process.exit(0);
manifest.asc = execFileSync(asc, ["--version"], { encoding: "utf8" }).trim();
manifest.commit = process.env.AS_SIMD_SOURCE_REVISION ?? execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
assert.match(manifest.commit, /^[a-f0-9]{40}$/);
writeFileSync(out + "/manifest.json", JSON.stringify(manifest, null, 2) + "\n");
