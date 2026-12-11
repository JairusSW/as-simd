import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [live, ...paths] = process.argv.slice(2);
const variants = await Promise.all(paths.map(async path => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("abort"); } },
  });
  const start = api.memory.grow(1) * 65536;
  return { api, start, view: new DataView(api.memory.buffer, start, 65536) };
}));

const kernels = live === "live" ? ["live", "byteTotal", "strict", "dependent"] :
  ["bmpByteLength", "jsonEscapeCount", "jsonSpaceCount", "nonAsciiUtf16"];
const patterns = [
  () => 0, () => 32, () => 0xffff, i => [9, 10, 13, 34, 92, 127, 128, 2047, 2048, 0x8000][i % 10],
  i => (i * 55313 + 113) & 65535,
];
for (const name of kernels) {
  for (const blocks of [0, 1, 2, 63, 64, 65, 127, 128, 129, 255, 256, 257, 511, 512, 513, 2048]) {
    for (const pattern of patterns) {
      for (const seed of [0, 0xfffffff0]) {
        const results = variants.map(({ api, start, view }) => {
          for (let lane = 0; lane < blocks * 8; lane++) view.setUint16(3 + 2 * lane, pattern(lane), true);
          return api[name](start + 3, blocks, seed);
        });
        assert.ok(results.every(result => result === results[0]), `${name} ${blocks} ${seed}`);
        if (live === "live") continue;
        let expected = 0;
        for (let lane = 0; lane < blocks * 8; lane++) {
          const unit = pattern(lane);
          if (name === "bmpByteLength") expected += 1 + Number(unit >= 128) + Number(unit >= 2048);
          if (name === "jsonEscapeCount") expected += Number(unit < 32 || unit === 34 || unit === 92);
          if (name === "jsonSpaceCount") expected += Number([9, 10, 13, 32].includes(unit));
          if (name === "nonAsciiUtf16") expected += Number(unit >= 128);
        }
        assert.equal(results[0], expected, name);
      }
    }
  }
  for (const { api, start } of variants) {
    assert.throws(() => api[name](start + 65536 - 1024, 129, 0), WebAssembly.RuntimeError);
  }
}
console.log("Affine counts matched tails, unaligned input, live locals, wrapping counts and traps.");
