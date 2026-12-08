import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [payload, ...modules] = process.argv.slice(2);
const json = readFileSync(payload, "utf8");
const input = Buffer.from(json, "utf16le");
const expected = JSON.parse(json).features.flatMap(f => f.geometry.coordinates.flat(2));
for (const file of modules) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(
    readFileSync(file), {env: {abort() { throw Error("AssemblyScript abort"); }}},
  );
  const ptr = api.__pin(api.__new(input.length, 2));
  const out = api.__pin(api.__new(expected.length * 8, 1));
  new Uint8Array(api.memory.buffer, ptr, input.length).set(input);
  const model = api.__pin(api.parse(ptr));
  assert.equal(api.readCoordinates(model, out), expected.length * 8, file);
  const data = new DataView(api.memory.buffer, out, expected.length * 8);
  for (const [i, n] of expected.entries())
    assert.equal(data.getFloat64(i * 8, true), n, `${file}, coordinate ${i}`);
}
console.log(`All models matched the independent oracle on ${expected.length} materialized binary64 values.`);
