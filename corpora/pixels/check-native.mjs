import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const paths = process.argv.slice(2);
assert.ok(paths.length >= 2);
const kernels = ["luma8To10", "pcm8To16", "depth16To32"];
const variants = paths.map(path => {
  const module = new WebAssembly.Module(readFileSync(path));
  const { exports: api } = new WebAssembly.Instance(module, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(1) * 65536;
  const view = new Uint8Array(api.memory.buffer, base, 65536);
  return { api, base, view };
});

const seed = Uint8Array.from({ length: 65536 }, (_, i) => (i * 73 + (i >>> 8)) & 255);
const cases = [
  ...[0, 1, 16, 31, 32, 33, 57, 128, 129, 511].flatMap(blocks => [
    [15, 32769, blocks],
    [313, 318, blocks],
    [318, 313, blocks],
    [313, 313, blocks],
    [65536 - blocks * 8, 32769, blocks],
    [15, 65536 - blocks * 16, blocks],
  ]),
  [65536 - 128 * 8 + 1, 15, 128],
  [15, 65536 - 128 * 16 + 1, 128],
  [0xfffffff9, 15, 128],
  [15, 0xfffffff1, 128],
];
function run({ api, base, view }, kernel, [src, dst, blocks]) {
  view.set(seed);
  const address = offset => offset >= 0xffff0000 ? offset : base + offset;
  let trapped = false;
  try {
    api[kernel](address(dst), address(src), 0, blocks);
  } catch (error) {
    assert.ok(error instanceof WebAssembly.RuntimeError);
    trapped = true;
  }
  return [trapped, view.slice()];
}
for (const kernel of kernels) for (const fixture of cases) {
  const expected = run(variants[0], kernel, fixture);
  for (const variant of variants.slice(1)) {
    assert.deepEqual(run(variant, kernel, fixture), expected, [kernel, ...fixture].join("/"));
  }
}
for (const variant of variants) {
  const [trapped, output] = run(variant, "pcm8To16", [15, 32769, 33]);
  assert.equal(trapped, false);
  let data = new DataView(output.buffer);
  for (let i = 0; i < 264; ++i) assert.equal(data.getUint16(32769 + 2 * i, true), seed[15 + i] << 8);
  const [, depth] = run(variant, "depth16To32", [15, 32769, 33]);
  data = new DataView(depth.buffer);
  for (let i = 0; i < 132; ++i) {
    const sample = seed[15 + 2 * i] | seed[16 + 2 * i] << 8;
    assert.equal(data.getUint32(32769 + 4 * i, true), sample * 0x10001);
  }
}
console.log("Native widening variants matched buffer bytes, aliasing, and writes before traps.");

for (const path of paths.filter(path => /\/(?:pairs4|zip4)\.wasm$/.test(path))) {
  const wat = readFileSync(path.replace(/\.wasm$/, ".wat"), "utf8");
  const loops = wat.split(/\n \(func /).filter(body => body.includes("-as-simd-widen-pairs"));
  assert.equal(loops.length, kernels.length, path);
  for (const body of loops) {
    const start = body.indexOf("-as-simd-widen-pairs");
    const end = body.indexOf("br_if", start);
    assert.ok(end > start, path);
    const group = body.slice(start, end);
    assert.equal(group.match(/\bv128\.load\b/g)?.length, 2, path);
    assert.equal(group.match(/\bv128\.store\b/g)?.length, 4, path);
  }
}
