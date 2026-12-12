import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const boundary = process.argv.includes("--boundary");
const variants = await Promise.all(process.argv.slice(2).filter(file => file !== "--boundary").map(async file => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file),
    { env: { abort() { throw Error("abort"); } } });
  return { api, base: api.__pin(api.__new(8192, 1)) };
}));
const data = Uint8Array.from({ length: 8192 }, (_, i) => i * 139 ^ (i >> 4));
const routes = {
  interleaveLow: lane => (lane >> 1) + 16 * (lane & 1),
  interleaveHigh: lane => 8 + (lane >> 1) + 16 * (lane & 1),
  interleaveHalfwordLow: lane => 2 * (lane >> 2) + (lane & 1) + 16 * ((lane >> 1) & 1),
  interleaveHalfwordHigh: lane => 8 + 2 * (lane >> 2) + (lane & 1) + 16 * ((lane >> 1) & 1),
  packLumaAlpha: lane => lane & 1 ? 32 : lane >> 1,
  extractStereoRight: lane => lane * 2 + 1,
  splitRedGreen: lane => (lane % 8) * 4 + (lane >> 3),
  splitBlueAlpha: lane => (lane % 8) * 4 + (lane >> 3) + 2,
};
const kernels = Object.entries(routes).filter(([name]) => name in variants[0].api);
assert.ok(kernels.length);
for (const [name, sourceLane] of kernels) {
  const readsB = name !== "packLumaAlpha";
  for (const blocks of [0, 1, 7, 65, 129]) {
    for (const [dst, a, b] of [[17, 2501, 5101], [2500, 2501, 5101], [2503, 2501, 5101],
      [5102, 2501, 5101], [2501, 2501, 2501], [17, 0x30000000, 5101],
      [17, 2501, 0x30000000], [0x30000000, 2501, 5101]]) {
      const expected = data.slice();
      const trapped = blocks !== 0 && Math.max(dst, a, readsB ? b : 0) > expected.length;
      if (!trapped) for (let block = 0; block < blocks; block++) {
        const offset = block * 16;
        const input = [...expected.slice(a + offset, a + offset + 16),
          ...expected.slice(b + offset, b + offset + 16)];
        input[32] = 255;
        expected.set(Uint8Array.from({ length: 16 }, (_, lane) => input[sourceLane(lane)]), dst + offset);
      }
      const scratch = variants.map(({ api, base }) => {
        new Uint8Array(api.memory.buffer, base, data.length).set(data);
        api.seedScratch?.();
        const call = () => api[name](base + dst, base + a, base + b, blocks);
        if (trapped) assert.throws(call, WebAssembly.RuntimeError, name);
        else call();
        assert.deepEqual(new Uint8Array(api.memory.buffer, base, data.length), expected, name);
        return [api.vectorScratch?.(), api.byteScratch?.()];
      });
      for (const value of scratch.slice(1)) assert.deepEqual(value, scratch[0], name);
    }
  }
}
console.log("Channel shuffles matched the scalar oracle through overlap, traps and live scratch.");

if (boundary) {
  for (const [name] of kernels) {
    const end = data.length - 25;
    for (const [dst, a, b] of [[17, end, 5101], [17, 2501, end], [end, 2501, 5101]]) {
      if (name === "packLumaAlpha" && b === end) continue;
      const results = variants.map(({ api }) => {
        api.memory.grow(1);
        const base = api.memory.buffer.byteLength - data.length;
        const bytes = new Uint8Array(api.memory.buffer, base, data.length);
        bytes.set(data);
        assert.throws(() => api[name](base + dst, base + a, base + b, 2), WebAssembly.RuntimeError, name);
        return bytes.slice();
      });
      for (const value of results.slice(1)) assert.deepEqual(value, results[0], name);
    }
  }
}
