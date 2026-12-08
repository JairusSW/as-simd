import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import b from "assemblyscript/binaryen";

const directory = process.argv[2] ?? "build/corpora/word-helpers";
const length = 65536;
for (const suite of ["word-helpers", "word-helpers-packed"]) {
  for (const profile of ["swar-0", "swar-1"]) {
    const file = join(directory, suite, profile + ".wasm");
    const module = b.readBinary(readFileSync(file));
    try {
      module.setFeatures(b.Features.All);
      const { value: allocator } = b.getExportInfo(module.getExport("__new"));
      const fn = module.getFunction(allocator);
      const { body } = b.getFunctionInfo(fn);
      const counter = "allocations";
      module.addGlobal(counter, b.i64, true, module.i64.const(0n));
      module.addGlobalExport(counter, counter);
      const increment = module.global.set(counter,
        module.i64.add(module.global.get(counter, b.i64), module.i64.const(1n)));
      b._BinaryenFunctionSetBody(fn, module.block(null, [increment, body], b.i32));
      assert.ok(module.validate());
      const { instance: { exports: api } } = await WebAssembly.instantiate(module.emitBinary(), {
        env: { abort() { throw Error("AssemblyScript abort"); } },
      });
      const start = api.__pin(api.__new(2 * length, 1));
      const bytes = new Uint8Array(api.memory.buffer);
      for (let i = 0; i < length; i++) bytes[start + i] = i % 251;
      for (const [name, fn] of Object.entries(api)) {
        if (typeof fn !== "function" || name.startsWith("__")) continue;
        const before = api.allocations.value;
        fn(start + length, start, 0, length / 16);
        const allocations = Number(api.allocations.value - before);
        if (profile === "swar-1") assert.equal(allocations, 0, name);
        console.log(JSON.stringify({ suite, profile, name, length, allocations }));
      }
    } finally {
      module.dispose();
    }
  }
}
