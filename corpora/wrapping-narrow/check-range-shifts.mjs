import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [dir] = process.argv.slice(2);
const kernels = [
  ["pcmQuantize", 2, 65536, (x) => (x << 16) >> 19],
  ["color10Bit", 2, 65536, (x) => x >>> 6],
  ["signedByteMask", 1, 256, (x) => (x << 24) >> 31],
];
for (const profile of ["plain", "control", "auto", "hand", "word-control", "word"]) {
  const wat = readFileSync(`${dir}/${profile}.wat`, "utf8");
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(`${dir}/${profile}.wasm`), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const src = api.__pin(api.__new(3 * 131072 + 128, 1)) + 33;
  const dst = src + 131073;
  let view = new DataView(api.memory.buffer);
  let bytes = new Uint8Array(api.memory.buffer);
  function refreshMemory() {
    if (view.buffer === api.memory.buffer) return;
    view = new DataView(api.memory.buffer);
    bytes = new Uint8Array(api.memory.buffer);
  }
  for (const [name, width, values, op] of kernels) {
    const body = wat.match(new RegExp(`^ \\(func [^\\n]+/${name} \\(param[\\s\\S]+?^ \\)`, "m"))?.[0];
    assert.ok(body, name);
    if (profile === "word") assert.doesNotMatch(body, /\bcall\b/, `${profile} ${name}`);
    else if (profile !== "word-control") {
      assert.equal(/\.narrow_i(?:16|32)x/.test(body), ["plain", "control"].includes(profile),
        `${profile} ${name}`);
    }
    const get = width === 1 ? p => view.getUint8(p) : p => view.getUint16(p, true);
    const put = width === 1 ? (p, x) => view.setUint8(p, x) : (p, x) => view.setUint16(p, x, true);
    const mask = 2 ** (8 * width) - 1;
    for (let i = 0; i < values; ++i) put(src + i * width, i);
    api[name](dst, src, values * width / 16);
    refreshMemory();
    for (let i = 0; i < values; ++i)
      assert.equal(get(dst + i * width), op(i) & mask, `${profile} ${name} lane ${i}`);

    for (const shift of [-5, 0, 5]) {
      for (let i = src - 16; i < src + 80; ++i) bytes[i] = i & 255;
      const expected = bytes.slice(src - 16, src + 80);
      const memory = new DataView(expected.buffer);
      for (let i = 16; i < 64; i += 16) {
        const lane = Array.from({ length: 16 / width }, (_, j) => {
          const offset = i + j * width;
          return op(width === 1 ? memory.getUint8(offset) : memory.getUint16(offset, true));
        });
        for (let j = 0; j < lane.length; ++j) {
          const offset = i + shift + j * width;
          if (width === 1) memory.setUint8(offset, lane[j]);
          else memory.setUint16(offset, lane[j], true);
        }
      }
      api[name](src + shift, src, 3);
      refreshMemory();
      assert.deepEqual(bytes.slice(src - 16, src + 80), expected, `${profile} ${name} overlap ${shift}`);
    }
    // Boxed vectors can grow linear memory. The trap check compares paths
    // whose generated kernels do not allocate.
    if (profile === "word-control") continue;
    for (const trapAtSource of [false, true]) {
      const end = view.byteLength;
      const input = trapAtSource ? end - 16 : src;
      const output = trapAtSource ? dst : end - 16;
      for (let i = 0; i < 16; i += width) put(input + i, 0xfefc & mask);
      bytes.fill(0x12, output, output + 16);
      assert.throws(() => api[name](output, input, 2), WebAssembly.RuntimeError);
      for (let i = 0; i < 16; i += width) assert.equal(get(output + i), op(0xfefc & mask) & mask);
    }
  }
}
console.log("All lane values, overlapping stores, and traps matched the quantization oracle.");
