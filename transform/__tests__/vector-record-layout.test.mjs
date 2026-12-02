import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
const dir = "build/transform-tests";
mkdirSync(dir, { recursive: true });
for (const mode of ["native", "fallback", "unoptimized"]) {
  const file = dir + "/vector-record-" + mode + ".wasm";
  execFileSync(
    "node_modules/.bin/asc",
    [
      "transform/__tests__/vector-record-layout.ts",
      "--config",
      "none",
      "--initialMemory",
      "2",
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
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(file), {
    env: {
      abort() {
        throw Error("abort");
      },
    },
  });
  assert.deepEqual(
    Array.from({ length: 9 }, (_, i) => api.layout(i)),
    [16, 32, 36, 48, 64, 66, 16, 33, 9],
  );
  assert.equal(api.constructed(), 88n);
  assert.equal(api.firstLane(), 0n);
  const ptr = api.memory.grow(1) * 65536 + 13;
  assert.equal(api.interleavedRead(ptr), 56n);
  api.storeRecord(ptr, 0x1234567812345678n, -9n);
  const data = new DataView(api.memory.buffer);
  assert.equal(data.getBigInt64(ptr + 16, true), 0x1234567812345678n);
  assert.equal(data.getBigInt64(ptr + 24, true), -9n);
  data.setBigInt64(ptr + 24, 733n, true);
  assert.equal(api.readRecord(ptr), 733n);
  assert.equal(api.moveWithReceivers(ptr + 7, ptr), 12);
  assert.equal(data.getBigInt64(ptr + 23, true), 0x1234567812345678n);
  assert.equal(data.getBigInt64(ptr + 31, true), 733n);
  for (const bad of [data.byteLength - 24, -16]) {
    const before = new Uint8Array(api.memory.buffer).slice(-16);
    assert.throws(
      () => api.storeRecord(bad, 11n, 22n),
      WebAssembly.RuntimeError,
    );
    assert.deepEqual(new Uint8Array(api.memory.buffer).slice(-16), before);
    assert.throws(() => api.readRecord(bad), WebAssembly.RuntimeError);
  }
}
console.log(
  "Native and SWAR raw records agree on layout, field bytes, inheritance and trapping writes.",
);
