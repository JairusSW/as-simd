import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [dir, arch] = process.argv.slice(2);
const kernels = [
  ["pcmGain2", 2, 2],
  ["pcmGain4", 2, 4],
  ["lumaGain2", 1, 2],
  ["lumaGain4", 1, 4],
];
const profiles = ["plain", "polyfill", "control", "auto", "hand"];
if (arch === "arm64") profiles.push("default");
const bodies = new Map();
for (const profile of profiles) {
  const bytes = readFileSync(`${dir}/${profile}.wasm`);
  const wat = readFileSync(`${dir}/${profile}.wat`, "utf8");
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const input = api.__pin(api.__new(4 * 65536 + 2, 1)) + 1;
  const output = input + 2 * 65536;
  let memory = new DataView(api.memory.buffer);
  for (const [name, width, gain] of kernels) {
    const body = wat.match(new RegExp(`^ \\(func [^\\n]+/${name} \\(param[\\s\\S]+?^ \\)`, "m"))?.[0];
    assert.ok(body, name);
    if (profile === "auto") assert.doesNotMatch(body, /call [^\n]*__new/, name);
    if (profile === "default") {
      const expected = name === "pcmGain2" ? "control" : "auto";
      assert.equal(body, bodies.get(expected + "/" + name), name + " default schedule");
    }
    bodies.set(profile + "/" + name, body);
    const bytes = width === 1;
    const size = bytes ? 256 : 65536;
    const offset = bytes ? 0 : -32768;
    const put = bytes ? (i, x) => memory.setUint8(i, x) : (i, x) => memory.setInt16(i, x, true);
    const get = bytes ? i => memory.getUint8(i) : i => memory.getInt16(i, true);
    for (let i = 0; i < size; ++i) put(input + width * i, offset + i);
    api[name](output, input, 0, size * width / 16);
    memory = new DataView(api.memory.buffer);
    for (let i = 0; i < size; ++i) {
      const expected = Math.min(size + offset - 1, Math.max(offset, (i + offset) * gain)) | 0;
      assert.equal(get(output + width * i), expected, `${profile} ${name} lane ${i}`);
    }
  }
}
console.log("Packed gains matched the scalar oracle for every input lane value.");
