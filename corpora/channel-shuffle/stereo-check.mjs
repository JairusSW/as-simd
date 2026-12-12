import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const variants = await Promise.all(process.argv.slice(2).map(async file => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file),
    { env: { abort() { throw Error("abort"); } } });
  const base = api.memory.grow(1) * 65536;
  return { api, base };
}));
const data = Uint8Array.from({ length: 65536 }, (_, i) => i * 173 ^ (i >> 7));
const edge = data.length - 23;
for (const name of ["splitStereo", "splitStereoRightFirst"]) {
  const rightFirst = name.endsWith("RightFirst");
  for (const blocks of [0, 1, 3, 63, 130]) {
    for (const [left, right, a, b] of [
      [17, 2501, 5003, 7501], [2493, 2501, 5003, 7501], [2501, 2501, 5003, 7501],
      [5005, 7501, 5003, 7501], [17, 5002, 5003, 7501],
      [edge, 2501, 5003, 7501], [17, edge, 5003, 7501],
      [17, 2501, edge, 7501], [17, 2501, 5003, edge],
    ]) {
      const expected = data.slice();
      let trapped = false;
      for (let block = 0; block < blocks; ++block) {
        const offset = block * 16;
        if (Math.max(a, b) + offset + 16 > data.length) {
          trapped = true;
          break;
        }
        const input = [...expected.slice(a + offset, a + offset + 16),
          ...expected.slice(b + offset, b + offset + 16)];
        for (const channel of rightFirst ? [1, 0] : [0, 1]) {
          const dst = (channel ? right : left) + offset;
          if (dst + 16 > data.length) {
            trapped = true;
            break;
          }
          expected.set(Uint8Array.from({ length: 16 }, (_, lane) => input[lane * 2 + channel]), dst);
        }
        if (trapped) break;
      }
      const scratches = variants.map(({ api, base }) => {
        const memory = new Uint8Array(api.memory.buffer, base, data.length);
        memory.set(data);
        api.seedScratch?.();
        const invoke = () => api[name](base + left, base + right, base + a, base + b, blocks);
        if (trapped) assert.throws(invoke, WebAssembly.RuntimeError, name);
        else invoke();
        assert.deepEqual(memory, expected, name);
        return [api.vectorScratch?.(), api.byteScratch?.()];
      });
      for (const scratch of scratches.slice(1)) assert.deepEqual(scratch, scratches[0], name);
    }
  }
}
console.log("Both stereo orders matched the scalar oracle through overlap, partial writes, and live scratch.");
