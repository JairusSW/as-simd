import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [dir] = process.argv.slice(2);
const modules = ["0", "1", "fast", "signed"].map(mode => new WebAssembly.Module(readFileSync(`${dir}/${mode}.wasm`)));
function instantiate(module) {
  return new WebAssembly.Instance(module, { env: { abort() { throw Error("AssemblyScript abort"); } } }).exports;
}
function readString(api, ptr) {
  const bytes = new DataView(api.memory.buffer).getUint32(ptr - 4, true);
  return Buffer.from(api.memory.buffer, ptr, bytes).toString("utf16le");
}
function emit(api, start, end) {
  try {
    return readString(api, api.emit(start, end));
  } catch (error) {
    assert.ok(error instanceof WebAssembly.RuntimeError, String(error));
    return "trap";
  }
}

const apis = modules.map(instantiate);
const tokens = ["0", "0000", "-0", "-000", "0.125", "-2.5E+10", "1e-9", "-1-3", "--4", "-9007199254740993123458", "-",
  "3e", "3.5x", '17{7.25:1e2}', '12x"-1.5"', "12α18e+5", "1e+2\t3.50",
  '"-1.0022E10"', '"escaped\\\"5.0"', '"unterminated\\', "true", "null", "漢字😀"];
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
    for (const result of results.slice(1)) assert.equal(result, results[0], text);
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
    for (const result of results.slice(1)) assert.equal(result, results[0], `${units} units, ${pastEnd} bytes past the page`);
  }
}

for (let n = 0; n < 34; ++n) {
  const text = `{"coordinates":[${" ".repeat(n)}-0,-123,6.230,1E-4,9007199254740993,5.0],"name":"-2.6e-5"}`;
  const input = Buffer.from(text, "utf16le");
  const results = apis.map(api => {
    const src = api.__pin(api.__new(input.length, 2));
    new Uint8Array(api.memory.buffer).set(input, src);
    const result = readString(api, api.forward(src));
    api.__unpin(src);
    return result;
  });
  assert.equal(JSON.stringify(JSON.parse(results[0])), JSON.stringify(JSON.parse(text)));
  for (const result of results.slice(1)) assert.equal(result, results[0], text);
}
console.log("Retained source scans matched scalar output across decimal boundaries, malformed tokens, and trapping spans.");
