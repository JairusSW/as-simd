import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const gains = {
  stereoGain: [21357, 28672],
  stereoPan: [0, 24576],
  stereoPhase: [-32768, -12345],
  stereoMix: [24576, -16384],
};
const clamp = value => Math.min(32767, Math.max(-32768, value));
const frames = 65536;
const bytes = frames * 4;
for (const path of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const src = api.memory.grow(9) * 65536 + 1;
  const dst = src + bytes + 2;
  const view = new DataView(api.memory.buffer);
  for (let i = 0; i < frames; i++) {
    view.setUint16(src + i * 4, i, true);
    view.setUint16(src + i * 4 + 2, (i * 4639 + 1) & 65535, true);
  }
  for (const [kernel, coefficients] of Object.entries(gains)) {
    const baseline = channel => kernel === "stereoMix" ? channel ? 32000 : -32000 : 0;
    for (let i = 0; i < frames * 2; i++) view.setInt16(dst + i * 2, baseline(i & 1), true);
    api[kernel](dst, src, 0, bytes / 16);
    for (let i = 0; i < frames * 2; i++) {
      const channel = i & 1;
      const product = clamp((view.getInt16(src + i * 2, true) * coefficients[channel] + 16384) >> 15);
      assert.equal(view.getInt16(dst + i * 2, true), clamp(product + baseline(channel)), `${kernel} lane ${i}`);
    }
  }
}
console.log("Stereo Q15 gain, pan, phase, and saturating mix matched all signed halfwords in both channels.");
