import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { packPrefix } from "../lib/pack-prefix.js";

// Keep the scratch locals live at return to test the last skipped iteration.
const wat = `(module
  (memory (export "memory") 1)
  (func $pack (export "pack") (param $s i32) (param $n i32) (param $d i32) (param $i i32) (result i32)
    (local $p i32) (local $a v128) (local $b v128)
    (loop $again
      (if (i32.le_s (i32.add (i32.add (local.get $i) (i32.const 16)) (i32.const 3)) (local.get $n))
        (then (block $work
          (local.set $i
            (if (result i32)
              (i32.eqz (v128.any_true (v128.and
                (local.tee $a (v128.load (local.tee $p (i32.add (local.get $s) (i32.shl (local.get $i) (i32.const 1))))))
                (v128.const i16x8 -128 -128 -128 -128 -128 -128 -128 -128))))
              (then (if (result i32)
                (v128.any_true (v128.and (local.tee $b (v128.load offset=16 (local.get $p)))
                  (v128.const i16x8 -128 -128 -128 -128 -128 -128 -128 -128)))
                (then (i32.const -2))
                (else (v128.store (local.get $d) (i8x16.narrow_i16x8_u (local.get $a) (local.get $b)))
                  (local.set $i (i32.add (local.get $i) (i32.const 16)))
                  (local.set $d (i32.add (local.get $d) (i32.const 16)))
                  (br $again))))
              (else (i32.const -1))))
          (nop)))))
    (i32.xor (i32.add (local.get $p) (local.get $i))
      (i32.xor (i32x4.extract_lane 0 (local.get $a)) (i32x4.extract_lane 2 (local.get $b))))))`;

function compile(text, transform, placement = "entry") {
  const m = b.parseText(text);
  m.setFeatures(b.Features.SIMD128 | b.Features.MutableGlobals);
  const f = m.getFunction("pack");
  const body = b.getExpressionInfo(b.getFunctionInfo(f).body);
  const prefix =
    transform === false ? 0 : packPrefix(m, f, body.children[0], placement);
  if (transform === null) {
    assert.equal(prefix, 0);
    m.dispose();
    return;
  }
  if (transform) assert.ok(prefix);
  if (transform && prefix !== body.children[0])
    b._BinaryenBlockSetChildAt(
      b.getFunctionInfo(f).body,
      0,
      m.block(null, [prefix, body.children[0]]),
    );
  assert.ok(m.validate());
  const bytes = m.emitBinary();
  m.dispose();
  return new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
}

for (const changed of [
  wat.replace(
    '(memory (export "memory") 1)',
    '(memory (export "memory") 1 2 shared)',
  ),
  wat.replace("offset=16", "offset=32"),
  wat.replace(
    "v128.store (local.get $d)",
    "v128.store offset=4 (local.get $d)",
  ),
  wat.replace("narrow_i16x8_u", "narrow_i16x8_s"),
  wat.replace(
    "(local.set $d (i32.add (local.get $d) (i32.const 16)))",
    "(local.set $d (i32.add (local.get $d) (i32.const 8)))",
  ),
  wat.replace(
    "(br $again)",
    "(i32.store (i32.const 0) (i32.const 9)) (br $again)",
  ),
  wat.replace("i32.add (local.get $s)", "i32.add (local.get $p)"),
])
  compile(changed, null);

const pair = [
  compile(wat, false),
  ...["entry", "resume", "spaced"].map((mode) => compile(wat, true, mode)),
];
for (const n of [63, 64, 66, 67, 80, 129, 131, 179]) {
  for (const [src, dst] of [
    [9, 1001],
    [13, 15],
    [65505, 16],
    [20, 65473],
  ]) {
    for (const i of [0, 2, 23])
      for (const event of [-1, 5, 72, 91]) {
        const results = pair.map((api) => {
          const bytes = new Uint8Array(api.memory.buffer);
          bytes.fill(0);
          for (let off = src, j = 0; off < bytes.length && j < n; off += 2, j++)
            bytes[off] = j === event ? 155 : 1 + (j % 125);
          try {
            return api.pack(src, n, dst, i);
          } catch (e) {
            assert.ok(e instanceof WebAssembly.RuntimeError);
            return "trap";
          }
        });
        for (let variant = 1; variant < pair.length; variant++) {
          assert.equal(results[0], results[variant]);
          assert.deepEqual(
            new Uint8Array(pair[0].memory.buffer),
            new Uint8Array(pair[variant].memory.buffer),
          );
        }
      }
  }
}
console.log(
  "Grouped vector packing preserved live scratch locals, overlap, bounds and slow paths.",
);
