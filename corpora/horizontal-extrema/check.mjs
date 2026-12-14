import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

for (const file of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const src = api.memory.grow(1) * 65536 + 17;
  const dst = src + 8192;
  const memory = new DataView(api.memory.buffer);
  let state = 0x85cab27b;
  for (let i = 0; i < 4096; ++i) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    memory.setUint8(src + i, state & 255);
  }
  const checks = [
    ["minimumDepth", 4, "getUint32", Math.min, [0, 1, 0x80000000, 0xffffffff]],
    ["pcmPeak", 2, "getInt16", Math.max, [-2147483648, -32768, 0, 98304]],
    ["maximumLuma", 1, "getUint8", Math.max, [0, 192, 256, 0xffffffff]],
  ];
  for (const [kernel, width, get, combine, seeds] of checks) {
    for (const seed of seeds) {
      for (const blocks of [0, 1, 3, 4, 5, 7, 8, 9, 31, 32, 65, 256]) {
        let expected = seed;
        for (let offset = 0; offset < blocks * 16; offset += width)
          expected = combine(expected, memory[get](src + offset, true));
        memory.setUint32(dst + 4, seed >>> 0, true);
        api[kernel](dst, src, blocks);
        assert.equal(memory.getUint32(dst, true), expected >>> 0, `${file}: ${kernel} seed=${seed} blocks=${blocks}`);
      }
    }
  }
}
console.log("Horizontal extrema matched independent unsigned depth, signed PCM, and byte brightness oracles.");
