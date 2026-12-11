import assert from "node:assert/strict";
import binaryen from "assemblyscript/binaryen";
import { rewriteScalarByteLoops } from "../../../transform/lib/scalar-byte-loops.js";

function scan(mutable) {
  const name = mutable ? "shorten" : "scan";
  const dirty = mutable ? "(local.set $limit (i32.sub (local.get $limit) (i32.const 4)))" : "";
  return `(func (export "${name}") (param $base i32) (param $limit i32) (result i64)
    (local $pos i32) (local $count i32) (local $word i64) (local $mask i64)
    (loop $words
      (if (i32.le_s (i32.add (local.get $pos) (i32.const 4)) (local.get $limit))
        (then
          (block $done
            (if (i64.eqz
                  (local.tee $mask (i64.and
                    (local.tee $word (i64.load (i32.add (local.get $base)
                      (i32.shl (local.get $pos) (i32.const 1)))))
                    (i64.const 0x8080808080808080))))
              (then
                (local.set $count (i32.add (local.get $count) (i32.const 4)))
                (local.set $pos (i32.add (local.get $pos) (i32.const 4)))
                (br $words)))
            (br_if $done (i64.ne (i64.and (local.get $word) (i64.const 0x40)) (i64.const 0)))
            ${dirty}
            (local.set $pos (i32.add (local.get $pos) (i32.const 4)))
            (br $words)))))
    (i64.xor (i64.add (local.get $word) (local.get $mask))
      (i64.xor (i64.extend_i32_u (local.get $pos))
               (i64.shl (i64.extend_i32_u (local.get $count)) (i64.const 16)))))`;
}

const wat = `(module (memory (export "memory") 1) ${scan(false)} ${scan(true)})`;
const variants = [];
for (const profile of ["0", "window8", "window8k"]) {
  const module = binaryen.parseText(wat);
  process.env.AS_SIMD_SWAR_CLEAN_RUNS = profile;
  rewriteScalarByteLoops(module);
  const text = module.emitText();
  assert.equal((text.match(/\(loop \$[^ ]+-as-simd-word-window\b/g) ?? []).length, profile === "0" ? 0 : 1);
  assert.equal(module.validate(), 1);
  const { instance: { exports: api } } = await WebAssembly.instantiate(module.emitBinary());
  variants.push(api);
  module.dispose();
}

for (const api of variants) {
  const bytes = new Uint8Array(api.memory.buffer);
  for (let i = 0; i < 8192; i++) bytes[3 + i] = (i * 37) & 63;
  bytes.set([0x84], 3 + 318);
  bytes.set([0x94], 3 + 1801);
  bytes.set([0xc5], 3 + 3192); // Exit the word loop even though its bound allows more.
}
for (const fn of ["scan", "shorten"]) {
  for (const len of [0, 4, 31, 32, 64, 170, 900, 1400, 1596, 1601, 4096]) {
    const expected = variants[0][fn](3, len);
    for (const api of variants.slice(1)) assert.equal(api[fn](3, len), expected, `${fn} ${len}`);
  }
}
console.log("Word windows preserved live locals and early exits and skipped mutable bounds.");
