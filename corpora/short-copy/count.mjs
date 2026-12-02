// Count observed copy lengths during one owned-model operation.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "../../transform/lib/visitor.js";

const [wasm, payload] = process.argv.slice(2);
const module = b.readBinary(readFileSync(wasm));
let sites = 0;
class ObserveCopies extends ExpressionRewriter {
  rewrite(expr) {
    if (b.getExpressionId(expr) === b.MemoryCopyId) {
      const { dest, source, size } = b.getExpressionInfo(expr);
      if (b.getExpressionId(size) !== b.ConstId) {
        sites++;
        const length = module.call("observeCopy", [size], b.i32);
        return module.memory.copy(dest, source, length);
      }
    }
    return expr;
  }
}
module.addFunctionImport("observeCopy", "profile", "length", b.i32, b.i32);
new ObserveCopies(module).run();
module.setFeatures(b.Features.All);
assert.ok(module.validate());
const counts = new Map();
const {
  instance: { exports: api },
} = await WebAssembly.instantiate(module.emitBinary(), {
  env: {
    abort() {
      throw Error("AssemblyScript abort");
    },
  },
  profile: {
    length(size) {
      counts.set(size, (counts.get(size) ?? 0) + 1);
      return size;
    },
  },
});
const input = Buffer.from(readFileSync(payload, "utf8"), "utf16le");
const ptr = api.__pin(api.__new(input.length, 2));
new Uint8Array(api.memory.buffer, ptr, input.length).set(input);
let model;
for (const phase of ["parse", "serialize"]) {
  counts.clear();
  if (phase === "parse") model = api.__pin(api.parse(ptr));
  else api.serialize(model);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const sizes = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 12);
  console.log(JSON.stringify({ phase, sites, total, sizes }));
}
