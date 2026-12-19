import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

const root = "build/byte-stride";
mkdirSync(root, { recursive: true });
async function build(target, mode, engine = "v8") {
  const prefix = engine === "v8" ? target : `${target}-${engine}`;
  const wasm = `${root}/${prefix}-${mode}.wasm`, wat = `${root}/${prefix}-${mode}.wat`;
  const env = { ...process.env, AS_SIMD_TARGET: target, AS_SIMD_ENGINE: engine };
  if (mode === "control") env.AS_SIMD_WORD_MAP_FUSION = "0";
  else delete env.AS_SIMD_WORD_MAP_FUSION;
  execFileSync("node_modules/.bin/asc", ["corpora/map-fusion/byte-stride-chains.ts", "--config", "none",
    "--disable", "simd", "-O3", "--exportRuntime", "--transform", "./transform", "-o", wasm, "-t", wat],
  { env, stdio: "pipe" });
  const { instance } = await WebAssembly.instantiate(readFileSync(wasm), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const source = readFileSync(wat, "utf8");
  const body = kernel => new RegExp(`^ \\(func \\$\\S*/${kernel} [^]*?\\n \\)`, "m").exec(source)?.[0] ?? "";
  const loops = kernel => (body(kernel).match(/\bloop \$/g) ?? []).length;
  const base = instance.exports.memory.grow(1) * 65536;
  return { api: instance.exports, body, loops, base };
}

function run({ api, base }, kernel, [dst, a, b, length]) {
  const memory = new Uint8Array(api.memory.buffer, base, 65536);
  for (let i = 0; i < memory.length; i++) memory[i] = (i * 31 + (i >> 6) * 17) & 255;
  let trapped = false;
  try {
    api[kernel](base + dst, base + a, base + b, length);
  } catch (error) {
    assert.ok(error instanceof WebAssembly.RuntimeError, String(error));
    trapped = true;
  }
  return { memory: memory.slice(), trapped };
}

for (const [target, engine] of [["arm64", "v8"], ["x64", "v8"], ["arm64", "wago"], ["x64", "wago"]]) {
  const control = await build(target, "control", engine), automatic = await build(target, "auto", engine);
  assert.equal(control.loops("byteLuma"), 3);
  assert.equal(automatic.loops("byteLuma"), 4, `${target} byte-offset maps fuse`);
  assert.equal(automatic.loops("byteFloat"), target === "arm64" && engine === "v8" ? 4 : 3);
  if (engine === "wago") assert.equal(automatic.body("byteFloat"), control.body("byteFloat"));
  for (const kernel of ["byteLuma", "byteFloat"]) {
    for (const args of [
      [32768, 0, 16384, 0], [32768, 0, 16384, 1],
      [32768, 0, 16384, 15], [32768, 0, 16384, 16],
      [32768, 0, 16384, 17], [32768, 0, 16384, 31],
      [32768, 0, 16384, 32], [32768, 0, 16384, 33],
      [0, 0, 16384, 64], [16384, 0, 16384, 64],
      [16385, 0, 16384, 64], [65520, 0, 16384, 32],
      [32768, 65520, 16384, 32], [32768, 0, 65520, 32],
      [65520, 0, 16384, 0xfffffff0], [65520, 0, 16384, 0xffffffff],
    ]) assert.deepEqual(run(automatic, kernel, args), run(control, kernel, args),
      `${target} ${kernel} ${args}`);
  }
  for (const variant of [control, automatic])
    for (const length of [0, 16, 32, 64, 1024]) {
      const args = [32768, 0, 16384, length];
      assert.deepEqual(run(variant, "byteLuma", args),
        run(variant, "countedLuma", [args[0], args[1], args[2], length / 16]),
      `${target} byte and vector induction ${length}`);
    }
}
console.log("Byte-stride maps match counted maps, aliases, partial tails, and trapping prefixes.");
