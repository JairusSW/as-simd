import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const kernels = [
  ["pngGraySub", 1, 1, false],
  ["pngRgbSub", 3, 1, false],
  ["pngRgbaSub", 4, 1, false],
  ["pcmStereoDelta", 4, 2, false],
  ["xorDelta", 1, 1, true],
];
for (const file of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  const base = api.__new ? api.__pin(api.__new(65536, 1)) : api.memory.grow(1) * 65536;
  for (const [name, stride, width, xor] of kernels)
    for (const blocks of [0, 1, 2, 3, 4, 5, 31, 64, 257])
      for (const inPlace of [false, true]) {
        const src = base + 1;
        const dst = inPlace ? src : base + 32771;
        const input = Uint8Array.from({ length: blocks * 16 }, (_, i) => (i * 73 + (i >> 2) * 127 + blocks) & 255);
        const memory = new Uint8Array(api.memory.buffer);
        memory.set(input, src);
        memory[dst + input.length] = 0xad;
        const expected = new Uint8Array(input.length);
        const getInput = new DataView(input.buffer), expectedView = new DataView(expected.buffer);
        for (let i = 0; i < input.length; i += width) {
          const delta = width === 1 ? input[i] : getInput.getUint16(i, true);
          const previous = i < stride ? 0 : width === 1 ? expected[i - stride] : expectedView.getUint16(i - stride, true);
          const value = xor ? delta ^ previous : delta + previous;
          if (width === 1) expected[i] = value;
          else expectedView.setUint16(i, value, true);
        }
        api[name](dst, src, blocks);
        const after = new Uint8Array(api.memory.buffer);
        assert.deepEqual(after.subarray(dst, dst + input.length), expected, `${file} ${name} ${blocks} ${inPlace}`);
        assert.equal(after[dst + input.length], 0xad);
      }
  console.log(`${file} matched the scalar delta reconstruction oracle.`);
}
