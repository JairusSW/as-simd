import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [dir, mode] = process.argv.slice(2);
const swar = mode === "swar";
const cases = [
  ["pcmGainShift", 2, (a, b) => (a << 3) + b],
  ["rotateByteDelta", 1, (a, b) => ((a << 3) | (a >>> 5)) - b],
  ["pcmQuantizedResidual", 2, (a, b) => ((a << 16) >> 19) - b],
];
const profiles = ["plain", "control", "auto", "hand", swar ? "polyfill" : "hand-auto"];
for (const profile of profiles) {
  const bytes = readFileSync(`${dir}/${profile}.wasm`);
  const wat = readFileSync(`${dir}/${profile}.wat`, "utf8");
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const start = api.__pin(api.__new(3 * 131072 + 32, 1)) + 1;
  const a = start, b = start + 131073, dst = start + 2 * 131073;
  let memory = new DataView(api.memory.buffer);
  for (const [name, width, oracle] of cases) {
    const body = wat.match(new RegExp(`^ \\(func [^\\n]+/${name} \\(param[\\s\\S]+?^ \\)`, "m"))?.[0];
    assert.ok(body, name);
    if (!swar)
      assert.equal(/\.narrow_i(?:16|32)x/.test(body), ["plain", "control"].includes(profile), `${profile} ${name}`);
    else if (profile === "auto")
      assert.doesNotMatch(body, /\bcall\b/, name + " stays in registers");
    const put = width === 1
      ? (addr, v) => memory.setUint8(addr, v)
      : (addr, v) => memory.setUint16(addr, v, true);
    const get = width === 1
      ? addr => memory.getUint8(addr)
      : addr => memory.getUint16(addr, true);
    for (let i = 0; i < 65536; ++i) {
      put(a + i * width, width === 1 ? i & 255 : i);
      put(b + i * width, width === 1 ? i >>> 8 : (i * 167 + 32767) & 65535);
    }
    api[name](dst, a, b, 65536 * width / 16);
    memory = new DataView(api.memory.buffer);
    for (let i = 0; i < 65536; ++i) {
      const offset = i * width;
      const expected = oracle(get(a + offset), get(b + offset)) & (width === 1 ? 255 : 65535);
      assert.equal(get(dst + offset), expected, `${profile} ${name} lane ${i}`);
    }
  }
}
console.log("The shift fusions matched the scalar oracle and kept the original lane widths.");
