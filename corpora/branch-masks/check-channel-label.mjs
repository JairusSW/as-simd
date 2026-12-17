import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import b from "assemblyscript/binaryen";

const directory = process.argv[2] ?? "build/channel-label-check";
const ordered = process.argv[3] === "ordered";
const variants = Object.fromEntries(["plain", "hand", "fold", "auto", "swar-0", "swar-1"].map(mode =>
  [mode, readFileSync(join(directory, mode + ".wasm"))]));

function body(bytes, kernel) {
  const module = b.readBinary(bytes);
  try {
    const { value } = b.getExportInfo(module.getExport(kernel));
    return b.emitText(b.getFunctionInfo(module.getFunction(value)).body);
  } finally {
    module.dispose();
  }
}

assert.ok(variants["swar-1"].length < variants["swar-0"].length);
const kernels = ordered ? [["rgbaGate", /i8x16\.gt_u/], ["pcmCeiling", /i16x8\.le_s/]] :
  [["calibratedColor", /i8x16\.le_u/], ["pcmLabels", /i16x8\.gt_u/]];
for (const [kernel, shape] of kernels) {
  assert.equal(body(variants.hand, kernel), body(variants.fold, kernel));
  assert.match(body(variants.auto, kernel), shape);
  assert.doesNotMatch(body(variants.auto, kernel), /i(?:8x16|16x8)\.(?:add_sat_[su]|min_[su]|max_[su]|eq|ne)\b/);
  const packed = body(variants["swar-1"], kernel);
  assert.notEqual(packed, body(variants["swar-0"], kernel));
  assert.match(packed, /\(i64\.load\b/);
  assert.doesNotMatch(packed, /\(call\b/, kernel + " must not allocate in the packed loop");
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
      const words = new DataView(api.memory.buffer);
      const length = 4096;
      if (kernel === "calibratedColor" || kernel === "rgbaGate") {
        for (let i = 0; i < length; i++) buffer[src + i] = Math.floor(i / 4) + i % 4 * 37;
      } else {
        const thresholds = [ordered ? 11000 : -14000, 25000, -600, 16000, -500, -500, -18700, 9000];
        for (let i = 0; i < length / 2; i++) {
          const delta = (i >>> 3) % 3 - 1;
          words.setInt16(src + i * 2, thresholds[i % thresholds.length] + delta, true);
        }
      }
      api[kernel](dst, src, 0, length / 16);
      outputs.push(buffer.slice(dst, dst + length));
      assert.throws(() => api[kernel](dst, buffer.length - 15, 0, 1), WebAssembly.RuntimeError);
      assert.deepEqual(buffer.slice(dst, dst + length), outputs.at(-1));
    }
    for (const output of outputs.slice(1)) assert.deepEqual(output, outputs[0]);
  }
}
console.log("The isolated native fold matches the handwritten body. Both packed builds also agree for misalignment, overlap, and traps.");
