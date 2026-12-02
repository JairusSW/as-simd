import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
const out = "build/transform-tests";
mkdirSync(out, { recursive: true });
for (const runtime of ["incremental", "minimal", "stub"]) {
  for (const mode of ["native", "fallback", "unoptimized"]) {
    const file = out + "/managed-" + runtime + "-" + mode + ".wasm";
    execFileSync(
      "node_modules/.bin/asc",
      [
        "transform/__tests__/managed-record.ts",
        "--config",
        "none",
        "--exportRuntime",
        "--runtime",
        runtime,
        mode === "unoptimized" ? "-O0" : "-O3",
        ...(mode === "native"
          ? ["--enable", "simd"]
          : ["--transform", "./transform"]),
        "-o",
        file,
      ],
      {
        env: {
          ...process.env,
          AS_SIMD_OPTIMIZE: mode === "unoptimized" ? "0" : "1",
        },
      },
    );
    const {
      instance: { exports: e },
    } = await WebAssembly.instantiate(readFileSync(file), {
      env: {
        abort() {
          throw Error(file);
        },
      },
    });
    assert.deepEqual(
      Array.from({ length: 5 }, (_, i) => e.layout(i)),
      [16, 32, 48, 64, 68],
    );
    const view = () => new DataView(e.memory.buffer);
    for (const only of [false, true]) {
      const flags = view().getUint32(
        Number(e.__rtti_base) + 4 * (1 + e.recordId(only)),
        true,
      );
      assert.equal(!!(flags & 32), only);
    }
    const pinned = e.__pin(e.vectorOnly());
    for (let round = 0; round < 10; round++) {
      const p = e.create();
      assert.equal(e.extra(), 311);
      view().setBigInt64(p + 16, -17n, true);
      view().setBigInt64(p + 56, BigInt(round), true);
      e.__collect();
      assert.equal(e.extra(), 311);
      assert.equal(e.inspect(), 179n + BigInt(round));
      assert.equal(view().getBigInt64(pinned, true), -31n);
    }
    const p = e.memory.grow(1) * 65536;
    const end = e.memory.buffer.byteLength;
    const bytes = new Uint8Array(e.memory.buffer);
    const seed = Uint8Array.from({ length: 64 }, (_, i) => 127 + i * 3);
    bytes.set(seed, p);
    const dv = view();
    assert.deepEqual(
      [0, 1, 2, 3].map((i) => e.project(p, i)),
      [
        dv.getInt8(p + 16),
        dv.getUint16(p + 20, true),
        dv.getFloat32(p + 24, true),
        dv.getFloat64(p + 24, true),
      ],
    );
    for (const offset of [0, 7, 15]) {
      bytes.set(seed, p);
      e.copy(p + offset, p);
      assert.deepEqual(
        bytes.slice(p + 16 + offset, p + 32 + offset),
        seed.slice(16, 32),
      );
    }
    for (const op of [0, 1, 2, 3])
      assert.throws(() => e.project(end - 20, op), WebAssembly.RuntimeError);
    for (const op of [0, 1, 2, 3])
      assert.throws(() => e.project(end - 29, op), WebAssembly.RuntimeError);
    e.fill(p, -23);
    assert.equal(dv.getInt32(p + 28, true), -23);
    if (mode !== "native")
      assert.equal(BigInt.asUintN(64, e.saved()), 0xffffffe9ffffffe9n);
    const expected = bytes.slice(p + 4, p + 20);
    e.capture(p, p + 1);
    assert.deepEqual(bytes.slice(p + 16, p + 32), expected);
    if (mode !== "native")
      assert.equal(
        BigInt.asUintN(64, e.saved()),
        dv.getBigUint64(p + 24, true),
      );
    const saved = e.saved();
    assert.throws(() => e.capture(p, end - 18), WebAssembly.RuntimeError);
    assert.equal(e.saved(), saved);
    for (const bad of [end - 27, -15]) {
      const tail = bytes.slice(-32);
      assert.throws(() => e.copy(bad, p), WebAssembly.RuntimeError);
      assert.deepEqual(bytes.slice(-32), tail);
    }
    assert.equal(e.orderedCopy(), 12612n);
    e.__unpin(pinned);
    e.__collect();
  }
}
console.log(
  "Managed vector layout, RTTI and reference tracing matched across three runtimes.",
);
