import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import binaryen from "assemblyscript/binaryen";

export async function allocationCounter(path) {
  const module = binaryen.readBinary(readFileSync(path));
  try {
    module.setFeatures(binaryen.Features.All);
    const allocator = module.getFunction(binaryen.getExportInfo(module.getExport("__new")).value);
    const { body } = binaryen.getFunctionInfo(allocator);
    module.addGlobal("allocations", binaryen.i64, true, module.i64.const(0n));
    module.addGlobalExport("allocations", "allocations");
    const count = module.global.get("allocations", binaryen.i64);
    const increment = module.global.set("allocations", module.i64.add(count, module.i64.const(1n)));
    binaryen._BinaryenFunctionSetBody(allocator, module.block(null, [increment, body], binaryen.i32));
    assert.ok(module.validate());
    const { instance } = await WebAssembly.instantiate(module.emitBinary(), {
      env: { abort() { throw Error("AssemblyScript abort"); } },
    });
    return instance.exports;
  } finally {
    module.dispose();
  }
}
