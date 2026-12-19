import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import binaryen from "assemblyscript/binaryen";

const root = "build/pointwise-binary";
const source = "corpora/pointwise-binary/index.ts";
const profiles = ["plain", "control", "word", "tile", "auto"];
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));
mkdirSync(root, { recursive: true });

for (const profile of profiles) {
  const mode = profile === "control" ? "0" : profile === "word" || profile === "tile" ? profile : undefined;
  const path = `${root}/${profile}.wasm`;
  execFileSync("node_modules/.bin/asc", [source, "--config", "none",
    profile === "plain" ? "--enable" : "--disable", "simd", "-O3", "--exportRuntime",
    ...(profile === "plain" ? [] : ["--transform", "./transform"]), "-o", path], {
    env: { ...env, ...(mode === undefined ? {} : { AS_SIMD_WORD_CURSOR_MAPS: mode }) }, stdio: "inherit",
  });
  if (profile !== "plain")
    execFileSync("wasm-tools", ["validate", "--features", "all,-simd,-relaxed-simd", path]);
}
execFileSync(process.execPath, ["corpora/check.mjs", ...profiles.map(profile => `${root}/${profile}.wasm`)],
  { stdio: "inherit" });
execFileSync(process.execPath, ["corpora/stream-order/traps.mjs", "--prime-heap", "--large-groups",
  ...profiles.map(profile => `${root}/${profile}.wasm`)], { stdio: "inherit" });

function bodies(profile) {
  const module = binaryen.readBinary(readFileSync(`${root}/${profile}.wasm`));
  try {
    const exports = [];
    for (let i = 0; i < module.getNumExports(); i++) {
      const info = binaryen.getExportInfo(module.getExportByIndex(i));
      if (info.kind !== binaryen.ExternalFunction || info.name.startsWith("__")) continue;
      exports.push([info.name, binaryen.emitText(binaryen.getFunctionInfo(module.getFunction(info.value)).body)]);
    }
    return new Map(exports);
  } finally { module.dispose(); }
}
const control = bodies("control"), word = bodies("word"), tile = bodies("tile"), auto = bodies("auto");
assert.equal(control.size, 26);
for (const group of [word, tile, auto]) assert.deepEqual([...group.keys()], [...control.keys()]);
const changed = [...control.keys()].map(name => ({ name, word: word.get(name) !== control.get(name),
  tile: tile.get(name) !== control.get(name), auto: auto.get(name) !== control.get(name) }));
const selected = new Set(["sub_i16", "avgr_u16", "andnot", "xor"]);
for (const { name } of changed)
  assert.equal(auto.get(name), selected.has(name) ? word.get(name) : control.get(name), name);
writeFileSync(`${root}/changed.json`, JSON.stringify(changed, null, 2) + "\n");
console.log(changed.filter(row => row.word || row.tile || row.auto));
