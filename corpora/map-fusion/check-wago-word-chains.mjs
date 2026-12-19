import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const root = "build/wago-word-chains";
mkdirSync(root, { recursive: true });
const original = readFileSync("corpora/map-fusion/chains.ts", "utf8");
const declaration = "    const offset = usize(i) << 4;\n";
assert.equal(original.split(declaration).length - 1, 11);
const sources = [["named", original],
  ["direct", original.replaceAll(declaration, "").replace(/\boffset\b/g, "(usize(i) << 4)")]];

async function build(form, source, mode) {
  const path = `${root}/${form}.ts`, wasm = `${root}/${form}-${mode}.wasm`;
  const wat = `${root}/${form}-${mode}.wat`;
  writeFileSync(path, source);
  const env = { ...process.env, AS_SIMD_TARGET: "x64", AS_SIMD_ENGINE: "wago" };
  if (mode === "control") env.AS_SIMD_WORD_MAP_FUSION = "0";
  else delete env.AS_SIMD_WORD_MAP_FUSION;
  execFileSync("node_modules/.bin/asc", [path, "--config", "none", "--disable", "simd", "-O3",
    "--exportRuntime", "--use", "HANDWRITTEN=0", "--transform", "./transform", "-o", wasm, "-t", wat],
  { env, stdio: "pipe" });
  const { instance } = await WebAssembly.instantiate(readFileSync(wasm), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const text = readFileSync(wat, "utf8");
  const body = kernel => new RegExp(`^ \\(func \\$\\S*/${kernel} [^]*?\\n \\)`, "m").exec(text)?.[0] ?? "";
  const base = instance.exports.memory.grow(1) * 65536;
  return { api: instance.exports, base, body };
}

function run({ api, base }, kernel, [dst, a, b, blocks]) {
  const bytes = new Uint8Array(api.memory.buffer, base, 65536);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 37 + (i >> 5) * 19) & 255;
  let trapped = false;
  try {
    api[kernel](base + dst, base + a, base + b, blocks);
  } catch (error) {
    assert.ok(error instanceof WebAssembly.RuntimeError, String(error));
    trapped = true;
  }
  return { bytes: bytes.slice(), trapped };
}

for (const [form, source] of sources) {
  const control = await build(form, source, "control");
  const automatic = await build(form, source, "auto");
  assert.notEqual(automatic.body("lumaMaskChain"), control.body("lumaMaskChain"), form);
  assert.equal(automatic.body("floatBlendChain"), control.body("floatBlendChain"), form);
  for (const kernel of ["pcmMixChain", "lumaMaskChain", "floatBlendChain"]) {
    for (const args of [
      [32768, 0, 16384, 0], [32768, 0, 16384, 1],
      [32768, 0, 16384, 7], [32768, 0, 16384, 8],
      [32768, 0, 16384, 17], [0, 0, 16384, 64],
      [16384, 0, 16384, 64], [16385, 0, 16384, 64],
      [65520, 0, 16384, 2], [32768, 65520, 16384, 2],
      [32768, 0, 65520, 2], [65520, 0, 16384, 0xffffffff],
    ]) assert.deepEqual(run(automatic, kernel, args), run(control, kernel, args),
      `${form} ${kernel} ${args}`);
  }
}
console.log("AMD64 Wago word chains preserve named and direct offsets, aliases, and trap prefixes.");
