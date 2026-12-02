import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { FieldAccessors, FieldCopies } from "../lib/field-copy.js";

// The names here stand for registered concrete field accessors. The code
// around the call determines whether its temporary may be removed.
function rewritten({
  extra = "",
  root = "~lib/memory/__stack_pointer",
  getter = "fieldRead",
  src = 12,
  dst = 32,
} = {}) {
  const module = b.parseText(`(module
    (memory 1)
    (global $~lib/memory/__stack_pointer (mut i32) (i32.const 32))
    (global $otherRoot (mut i32) (i32.const 64))
    (func $fieldRead (param i32) (result i32) (local.get 0))
    (func $customRead (param i32) (result i32) (local.get 0))
    (func $fieldWrite (param i32 i32) (nop))
    (func $copy (param i32 i32) (local i32)
      (call $fieldWrite (local.get 0) (block (result i32)
        (local.set 2 (call $${getter} (local.get 1)))
        (i32.store (global.get $${root}) (local.get 2)) (local.get 2)))
      ${extra}))`);
  const fields = new FieldAccessors();
  fields.reads.set("fieldRead", src);
  fields.writes.set("fieldWrite", dst);
  new FieldCopies(module, fields).run();
  assert.ok(module.validate());
  const text = module.emitText();
  module.dispose();
  return text.includes("i64.store");
}

assert.equal(rewritten(), true);
assert.equal(rewritten({ extra: "(drop (local.get 2))" }), false);
assert.equal(
  rewritten({
    extra: "(drop (select (local.get 2) (i32.const 0) (local.get 1)))",
  }),
  false,
);
assert.equal(rewritten({ root: "otherRoot" }), false);
assert.equal(rewritten({ getter: "customRead" }), false);
assert.equal(rewritten({ dst: 0xfffffffc }), false);
console.log(
  "Field transfer fusion retained observable locals, custom calls and non-runtime roots.",
);
