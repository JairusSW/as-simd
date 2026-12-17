import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [dir] = process.argv.slice(2);
const kernels = {
  pcmMagnitude: [2, [0, 1, 32767, 32768, 32769, 65535], x => Math.abs(x << 16 >> 16) & 65535],
  lumaBrightness: [1, [0, 1, 231, 232, 254, 255], x => Math.min(x + 24, 255)],
  thresholdImage: [1, [0, 1, 95, 96, 254, 255], x => x > 95 ? 255 : 0],
  depthClamp: [2, [0, 1, 4094, 4095, 4096, 65535], x => Math.min(x, 4095)],
  pixelMask: [1, [0, 1, 126, 127, 128, 255], x => x & 127],
  floatEnvelope: [4, [0, 1, 0x80000000, 0x80000001, 0xff800000, 0xffc12345, 0x7fa12345], x => x & 0x7fffffff],
};
const size = 262144;
const cases = [[1, 70003, 0], [1, 70003, 4097], [70003, 70003, 4095], [70003, 70003, 4096],
  [70003, 70003, 4097], [70001, 70003, 4097], [70005, 70003, 4097],
  [size - 128, size - 128, 4097], [size - 127, 70003, 4097], [70003, size - 127, 4097]];
for (const profile of ["plain", "control", "auto"]) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(`${dir}/${profile}.wasm`), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(size / 65536) * 65536;
  const actual = new Uint8Array(api.memory.buffer, base, size);
  for (const [name, [width, edges, map]] of Object.entries(kernels)) {
    const read = width === 1 ? "getUint8" : width === 2 ? "getUint16" : "getUint32";
    const write = width === 1 ? "setUint8" : width === 2 ? "setUint16" : "setUint32";
    for (const [dst, src, blocks] of cases) {
      const expected = Uint8Array.from({ length: size }, (_, i) => i * 13 ^ (i >>> 4));
      const data = new DataView(expected.buffer);
      for (let lane = 0; src + (lane + 1) * width <= size && lane * width < blocks * 16; ++lane) {
        const block = Math.floor(lane * width / 16);
        const edge = edges[(lane + block) % edges.length];
        // A dense prefix and a second burst leave long runs of fixed points.
        const active = block < blocks / 8 || block >= blocks / 2 && block < blocks * 5 / 8;
        data[write](src + lane * width, active ? edge : map(edge), true);
      }
      actual.set(expected);
      let completed = 0;
      for (; completed < blocks; ++completed) {
        const offset = completed * 16;
        if (Math.max(src, dst) + offset + 16 > size) break;
        const mapped = Array.from({ length: 16 / width }, (_, lane) => map(data[read](src + offset + lane * width, true)));
        mapped.forEach((value, lane) => data[write](dst + offset + lane * width, value, true));
      }
      const invoke = () => api[name](base + dst, base + src, 0, blocks);
      if (completed < blocks) assert.throws(invoke, WebAssembly.RuntimeError);
      else if (name === "depthClamp") assert.equal(invoke(), blocks * 48 - 1);
      else invoke();
      assert.deepEqual(actual, expected, `${profile}/${name}: ${dst}, ${src}, ${blocks}`);
    }
  }
}
