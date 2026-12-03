import { Transform } from "assemblyscript/dist/transform.js";

// Run before as-simd so normal loop and predicate recognition sees the
// specialized callees. The original public signatures remain available.
export default class extends Transform {
  afterCompile(module) {
    module.runPasses(["monomorphize", "dce", "vacuum"]);
  }
}
