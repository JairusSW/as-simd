import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [dir] = process.argv.slice(2);
const modules = [0, 1].map(mode => new WebAssembly.Module(readFileSync(`${dir}/${mode}.wasm`)));
function instantiate(module) {
  return new WebAssembly.Instance(module, { env: { abort() { throw Error("AssemblyScript abort"); } } }).exports;
}
function emit(api, start, end) {
  try {
    const ptr = api.emit(start, end);
    const bytes = new DataView(api.memory.buffer).getUint32(ptr - 4, true);
    return Buffer.from(api.memory.buffer, ptr, bytes).toString("utf16le");
  } catch (error) {
    assert.ok(error instanceof WebAssembly.RuntimeError, String(error));
    return "trap";
  }
}

const apis = modules.map(instantiate);
const tokens = ["0", "0000", "-0", "0.125", "-2.5E+10", "1e-9", "9007199254740993123458", "-",
  "3e", "3.5x", '"-1.0022E10"', '"escaped\\\"5.0"', '"unterminated\\', "true", "null", "漢字😀"];
for (const prefix of [" ", "[[0,12,345,6789],", "[" + "9".repeat(73), ",e.漢"]) {
  for (let n = 0; n < 42; ++n) for (const token of tokens) {
    const text = prefix + " ".repeat(n) + token + ",99,3.50,[-0],\"x\",22e0]";
    const input = Buffer.from(text, "utf16le");
    const results = apis.map(api => {
      const allocation = api.__pin(api.__new(input.length + 1, 1));
      const start = allocation + (n & 1);
      new Uint8Array(api.memory.buffer).set(input, start);
      const result = emit(api, start, start + input.length);
      api.__unpin(allocation);
      return result;
    });
    assert.equal(results[1], results[0], text);
  }
}

for (const units of [0, 1, 15, 16, 17, 31, 32, 33, 87]) {
  for (const pastEnd of [0, 1, 2, 32]) {
    const results = modules.map(module => {
      const api = instantiate(module);
      api.memory.grow(1);
      const end = api.memory.buffer.byteLength;
      const start = end - units * 2;
      Buffer.from(api.memory.buffer, start, units * 2).fill(Buffer.from("3,", "utf16le"));
      return emit(api, start, end + pastEnd);
    });
    assert.equal(results[1], results[0], `${units} units, ${pastEnd} bytes past the page`);
  }
}
console.log("Retained source scans matched scalar output across decimal boundaries, malformed tokens, and trapping spans.");
