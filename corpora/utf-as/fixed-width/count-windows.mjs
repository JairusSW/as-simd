import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "../../../transform/lib/visitor.js";

const [wasm, json, wiki] = process.argv.slice(2);
const module = b.readBinary(readFileSync(wasm));
module.setFeatures(b.Features.All);
const tail = "1,0,3,2,5,4,7,6,9,8,11,10,0,0,0,0";
const count = "__asSimdTwoWindows";
module.addGlobal(count, b.i32, true, module.i32.const(0));
module.addGlobalExport(count, count);

class CountTwoWindows extends ExpressionRewriter {
  sites = 0;

  rewrite(expr) {
    if (b.getExpressionId(expr) !== b.SIMDShuffleId ||
        [...b.getExpressionInfo(expr).mask].join(",") !== tail) return expr;
    this.sites++;
    return this.module.block(null, [
      this.module.global.set(count, this.module.i32.add(this.module.global.get(count, b.i32), this.module.i32.const(1))),
      expr,
    ], b.v128);
  }
}
const counter = new CountTwoWindows(module);
counter.run();
assert.equal(counter.sites, 1, "expected one whole-window tail shuffle");
assert.ok(module.validate());
const output = module.emitBinary();
module.dispose();

const fixtures = [
  ["dense-cyrillic", Buffer.from("ПриветмирЗдравствуй".repeat(1024))],
  ...["russian", "chinese", "english", "japanese"].map(name =>
    [name, readFileSync(join(wiki, name + ".html"))]),
  ...["canada", "citm_catalog", "twitter"].map(name =>
    [name, readFileSync(join(json, name + ".min.json"))]),
];
for (const [name, bytes] of fixtures) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(output, {
    env: { abort() { throw Error("abort"); } },
  });
  const stride = Math.ceil((bytes.length + 16) / 16) * 16;
  const src = api.__pin(api.__new(stride * 3, 1));
  const dst = src + stride;
  new Uint8Array(api.memory.buffer, src, bytes.length).set(bytes);
  const units = api.utf8_to_utf16le(src, bytes.length, dst);
  assert.deepEqual(Buffer.from(api.memory.buffer, dst, units * 2), Buffer.from(bytes.toString(), "utf16le"));
  const windows = api[count].value;
  console.log(JSON.stringify({ name, bytes: bytes.length, windows, coveredBytes: windows * 60 }));
}
