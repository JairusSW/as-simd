import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { reuseNativeWindows } from "../lib/native-windows.js";

const wat = `(module
 (memory 1)
 (func $filter (param $dst i32) (param $src i32) (param $count i32)
  (local $saved i32)
  (v128.store (local.get $dst)
   (i16x8.min_s
    (i16x8.min_s (v128.load (local.get $src)) (v128.load offset=2 (local.get $src)))
    (v128.load offset=4 (local.get $src))))
  (local.set $dst (i32.add (local.get $dst) (i32.const 16)))
  (local.set $src (i32.add (local.get $src) (i32.const 16))))
)`;
const settings = {
  layout: "roll-lanes-stream4-index",
  minimum: 8,
  adaptive: false,
  rowLayouts: [],
  rowMinimum: 8,
};

for (const feature of [0, b.Features.Memory64, b.Features.MultiMemory, b.Features.CustomPageSizes]) {
  const module = b.parseText(wat);
  try {
    module.setFeatures(b.Features.SIMD128 | feature);
    const fn = module.getFunction("filter");
    const { children } = b.getExpressionInfo(b.getFunctionInfo(fn).body);
    const grouped = reuseNativeWindows(module, fn, children, 2, 3, "windows", settings);
    assert.equal(Boolean(grouped), feature === 0);
  } finally {
    module.dispose();
  }
}
console.log("Native window guards require conventional single-memory Wasm32.");
