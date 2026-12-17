import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [dir] = process.argv.slice(2);
const wat = Object.fromEntries(["auto", "default"].map(name => [name, readFileSync(`${dir}/${name}.wat`, "utf8")]));
function functionBody(text, kernel) {
  return text.split(new RegExp(`\\n \\(func \\$[^\\s]*/${kernel} `))[1]?.split("\n (func ")[0];
}
const cases = {
  clipLuma: [1, false, [16], [235]],
  clipSignedPixels: [1, true, [-56], [91]],
  limitPcm: [2, true, [-17000], [14000]],
  clipSensorLevels: [4, false, [128], [2 ** 32 - 1000]],
  clipCameraChannels: [1, false, [16, 24, 32, 156, 16, 24, 32, 156, 0, 22, 35, 40, 0, 22, 35, 40],
    [112, 217, 227, 250, 112, 217, 227, 250, 239, 113, 249, 251, 239, 113, 249, 251]],
  limitPcmChannels: [2, true, [-14000, -16000, -17000, 1024, -23000, -22000, -22000, -16000],
    [13000, 14000, -1024, 29500, 17000, 14000, -4096, 29000]],
};
const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(`${dir}/auto.wasm`), {
  env: { abort() { throw Error("AssemblyScript abort"); } },
});
const base = api.memory.grow(2) * 65536;
const memory = new Uint8Array(api.memory.buffer, base, 131072);
for (const [kernel, [width, signed, low, high]] of Object.entries(cases)) {
  assert.match(functionBody(wat.auto, kernel) ?? "", /ClampStream/, kernel);
  const defaultBody = functionBody(wat.default, kernel);
  assert.ok(defaultBody, kernel);
  assert.equal(/ClampStream/.test(defaultBody), low.length > 1, kernel);
  const kind = `${signed ? "Int" : "Uint"}${width * 8}`;
  // Both directions of overlap and disjoint spans must preserve ordered vector stores.
  for (const [dst, src] of [[19, 70003], [70003, 70003], [70005, 70003], [70001, 70003]]) {
    const blocks = 1041;
    const expected = Uint8Array.from({ length: memory.length }, (_, i) => i * 13 ^ (i >> 4));
    const data = new DataView(expected.buffer);
    for (let lane = 0; lane < blocks * 16 / width; lane++) {
      const idx = lane % low.length;
      const edges = [low[idx] - 1, low[idx], low[idx] + 1, high[idx] - 1, high[idx], high[idx] + 1];
      data[`set${kind}`](src + lane * width, edges[(lane + Math.floor(lane * width / 16)) % edges.length], true);
    }
    memory.set(expected);
    for (let offset = 0; offset < blocks * 16; offset += 16) {
      const vector = Array.from({ length: 16 / width }, (_, lane) => {
        const idx = lane % low.length;
        const x = data[`get${kind}`](src + offset + lane * width, true);
        return Math.max(low[idx], Math.min(high[idx], x));
      });
      vector.forEach((x, lane) => data[`set${kind}`](dst + offset + lane * width, x, true));
    }
    api[kernel](base + dst, base + src, 0, blocks);
    assert.deepEqual(memory, expected, `${kernel} ${dst},${src}`);
  }
}
