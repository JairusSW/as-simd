import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { foldStencilMask } from "../../transform/lib/stencil-mask.js";

for (const shared of [false, true]) {
  const m = new b.Module();
  m.setFeatures(b.Features.SIMD128 | (shared ? b.Features.Atomics : 0));
  m.setMemory(1, 1, "memory", [], shared);
  const load = (offset, local = 0) => m.v128.load(offset, 1, m.local.get(local, b.i32));
  const lane = m.i8x16;
  const classify = (value, bound = 127) => lane.bitmask(lane.gt_u(value, lane.splat(m.i32.const(bound))));
  const mask = classify(lane.max_u(lane.max_u(load(0), load(1)), load(2)));
  const func = m.addFunction("scan", b.createType([b.i32, b.i32]), b.i32, [], mask);
  assert.equal(foldStencilMask(m, func, mask, false) !== mask, !shared);
  assert.equal(foldStencilMask(m, func, mask, false, true), mask);
  if (!shared) {
    for (const unchanged of [
      classify(lane.max_u(lane.max_u(load(0), load(1)), load(2, 1))),
      classify(lane.max_u(lane.max_u(load(0), load(1)), load(3))),
      classify(lane.max_u(lane.max_s(load(0), load(1)), load(2))),
      classify(lane.max_u(lane.max_u(load(0), load(1)), load(2)), 255),
      classify(lane.max_u(lane.max_u(load(0xfffffff0), load(0xfffffff1)), load(0xfffffff2))),
    ]) assert.equal(foldStencilMask(m, func, unchanged, true), unchanged);
  }
  m.dispose();
}
console.log("Stencil mask guards preserved shared memory, distinct bases, unsupported tails, and mixed lane orders.");
