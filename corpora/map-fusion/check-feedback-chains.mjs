import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

const root = "build/feedback-chains";
mkdirSync(root, { recursive: true });
async function build(mode) {
  const wasm = `${root}/${mode}.wasm`, wat = `${root}/${mode}.wat`;
  const env = { ...process.env, AS_SIMD_TARGET: "x64", AS_SIMD_ENGINE: "v8" };
  if (mode === "control") env.AS_SIMD_WORD_MAP_FUSION = "0";
  else delete env.AS_SIMD_WORD_MAP_FUSION;
  execFileSync("node_modules/.bin/asc", ["corpora/map-fusion/feedback-chains.ts", "--config", "none",
    "--disable", "simd", "-O3", "--exportRuntime", "--transform", "./transform", "-o", wasm, "-t", wat],
  { env, stdio: "pipe" });
  const { instance } = await WebAssembly.instantiate(readFileSync(wasm), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const source = readFileSync(wat, "utf8");
  const body = kernel => new RegExp(`^ \\(func \\$\\S*/${kernel} [^]*?\\n \\)`, "m").exec(source)?.[0] ?? "";
  const base = instance.exports.memory.grow(1) * 65536;
  return { api: instance.exports, body, base };
}

const control = await build("control"), automatic = await build("auto");
for (const kernel of ["xorFeedback", "thresholdFeedback", "floatFeedback"])
  assert.ok(control.body(kernel) && automatic.body(kernel), kernel);
assert.notEqual(automatic.body("xorFeedback"), control.body("xorFeedback"));
assert.equal(automatic.body("thresholdFeedback"), control.body("thresholdFeedback"),
  "keep the packed saturation stream at function scope");
assert.equal(automatic.body("floatFeedback"), control.body("floatFeedback"),
  "avoid expanded floating-point stages");

function run({ api, base }, kernel, [dst, side, input, blocks]) {
  const bytes = new Uint8Array(api.memory.buffer, base, 65536);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 37 + (i >> 5) * 19) & 255;
  let trapped = false;
  try {
    api[kernel](base + dst, base + side, base + input, blocks);
  } catch (error) {
    assert.ok(error instanceof WebAssembly.RuntimeError, String(error));
    trapped = true;
  }
  return { bytes: bytes.slice(), trapped };
}

for (const kernel of ["xorFeedback", "thresholdFeedback", "floatFeedback"]) {
  for (const args of [
    [32768, 16384, 0, 0], [32768, 16384, 0, 1],
    [32768, 16384, 0, 3], [32768, 16384, 0, 65],
    [16384, 16384, 0, 65], [16384, 16385, 0, 65],
    [65520, 16384, 0, 3], [32768, 65520, 0, 3], [32768, 16384, 65520, 3],
  ]) assert.deepEqual(run(automatic, kernel, args), run(control, kernel, args), `${kernel} ${args}`);
}
console.log("AMD64 word-map selection preserves two-output feedback, aliases, and trapping prefixes.");
