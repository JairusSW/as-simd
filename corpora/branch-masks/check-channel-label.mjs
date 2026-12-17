import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import b from "assemblyscript/binaryen";

const directory = process.argv[2] ?? "build/channel-label-check";
const variants = Object.fromEntries(["plain", "hand", "fold", "auto", "swar-0", "swar-1"].map(mode =>
  [mode, readFileSync(join(directory, mode + ".wasm"))]));

function body(bytes) {
  const module = b.readBinary(bytes);
  try {
    const { value } = b.getExportInfo(module.getExport("calibratedColor"));
    return b.emitText(b.getFunctionInfo(module.getFunction(value)).body);
  } finally {
    module.dispose();
  }
}

assert.equal(body(variants.hand), body(variants.fold));
assert.match(body(variants.auto), /i8x16\.le_u/);
assert.doesNotMatch(body(variants.auto), /i8x16\.(?:add_sat_u|min_u|max_u|eq)\b/);
assert.notEqual(body(variants["swar-1"]), body(variants["swar-0"]));
assert.ok(variants["swar-1"].length < variants["swar-0"].length);
for (const [srcOffset, dstOffset] of [[1025, 8193], [1025, 1026], [1025, 1001]]) {
  const outputs = [];
  for (const bytes of Object.values(variants)) {
    const { exports: api } = new WebAssembly.Instance(new WebAssembly.Module(bytes), {
      env: { abort() { throw new Error("AssemblyScript abort"); } },
    });
    const base = api.memory.grow(1) * 65536;
    const src = base + srcOffset;
    const dst = base + dstOffset;
    const buffer = new Uint8Array(api.memory.buffer);
    const length = 4096;
    for (let i = 0; i < length; i++) buffer[src + i] = Math.floor(i / 4) + i % 4 * 37;
    api.calibratedColor(dst, src, length / 16);
    outputs.push(buffer.slice(dst, dst + length));
    assert.throws(() => api.calibratedColor(dst, buffer.length - 15, 1), WebAssembly.RuntimeError);
    assert.deepEqual(buffer.slice(dst, dst + length), outputs.at(-1));
  }
  for (const output of outputs.slice(1)) assert.deepEqual(output, outputs[0]);
}
console.log("The isolated native fold matches the handwritten body. Both packed builds also agree for misalignment, overlap, and traps.");
