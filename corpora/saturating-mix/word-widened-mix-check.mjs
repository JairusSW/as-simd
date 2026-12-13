import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [dir] = process.argv.slice(2);
const kernels = [
  ["pcmMix", true, 1],
  ["pcmSubtractClipped", true, -1],
  ["overlayLuma", false, 1],
  ["subtractLuma", false, -1],
];
const profiles = ["plain", "native", "polyfill", "control", "hand", "auto"];
const blockBytes = 65536;
for (const profile of profiles) {
  const bytes = readFileSync(`${dir}/${profile}.wasm`);
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const left = api.__pin(api.__new(3 * blockBytes + 8, 1)) + 1;
  const right = left + blockBytes + 1;
  const dest = right + blockBytes + 1;
  let data = new DataView(api.memory.buffer);
  for (const [name, signed, direction] of kernels) {
    const width = signed ? 2 : 1;
    const lower = signed ? -32768 : 0;
    const upper = signed ? 32767 : 255;
    const count = blockBytes / width;
    const edge = [-32768, -32767, -16384, -1, 0, 1, 16384, 32766, 32767];
    let state = 0x3c14753d;
    const random = () => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return state << 16 >> 16;
    };
    const put = (addr, value) => signed ? data.setInt16(addr, value, true) : data.setUint8(addr, value);
    const get = addr => signed ? data.getInt16(addr, true) : data.getUint8(addr);
    const expected = new Int32Array(count);
    for (let i = 0; i < count; ++i) {
      const x = signed ? (i < 81 ? edge[i % 9] : random()) : i & 255;
      const y = signed ? (i < 81 ? edge[Math.floor(i / 9)] : random()) : i >>> 8;
      put(left + width * i, x);
      put(right + width * i, y);
      expected[i] = Math.min(upper, Math.max(lower, x + direction * y));
    }
    api[name](dest, left, right, blockBytes / 16);
    data = new DataView(api.memory.buffer);
    for (let i = 0; i < count; ++i)
      assert.equal(get(dest + width * i), expected[i], `${profile} ${name} lane ${i}`);
  }
}

const wat = readFileSync(`${dir}/auto.wat`, "utf8");
for (const [name] of kernels) {
  const body = wat.match(new RegExp(`^ \\(func [^\\n]+/${name} \\(param[\\s\\S]+?^ \\)`, "m"))?.[0];
  assert.ok(body, name);
  assert.doesNotMatch(body, /call [^\n]*(__new|V128Fallback)/, name);
}
assert.notDeepEqual(readFileSync(`${dir}/auto.wasm`), readFileSync(`${dir}/control.wasm`));
console.log("Widened mixes matched all byte pairs, signed halfword boundaries, and random PCM pairs.");
