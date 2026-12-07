import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

for (const file of process.argv.slice(2)) {
  const m = b.readBinary(readFileSync(file));
  m.setFeatures(b.Features.All);
  const { value: name } = b.getExportInfo(m.getExport("__new"));
  const fn = m.getFunction(name);
  const { body } = b.getFunctionInfo(fn);
  const counter = "allocation-count";
  m.addGlobal(counter, b.i64, true, m.i64.const(0n));
  m.addGlobalExport(counter, counter);
  const increment = m.global.set(counter, m.i64.add(m.global.get(counter, b.i64), m.i64.const(1n)));
  b._BinaryenFunctionSetBody(fn, m.block(null, [increment, body], b.i32));
  if (!m.validate()) throw new Error("invalid instrumented Wasm");
  const { instance: {exports: e} } = await WebAssembly.instantiate(m.emitBinary(), {env: {abort(){throw Error("abort");}}});
  const size = 1024 * 1024;
  const ptr = e.__pin(e.__new(size + 32, 1));
  const input = new Uint8Array(e.memory.buffer, ptr, size);
  for (let i = 0; i < size; i++) input[i] = i % 251;
  const before = e[counter].value;
  e.hash(ptr, size, ptr + size);
  const out = Buffer.from(new Uint8Array(e.memory.buffer, ptr + size, 32)).toString("hex");
  assert.equal(out, "74cb441fd087764ca9c3694da742ebe30cbeb3060a17009ca81825c7a8d10343");
  console.log(file, (e[counter].value - before).toString());
  m.dispose();
}
