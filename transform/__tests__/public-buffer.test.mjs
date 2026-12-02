import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = "build/transform-tests/public-buffer";
mkdirSync(dir, { recursive: true });
for (const flags of [["--enable", "simd"], ["--transform", "./transform"]]) {
  for (const runtime of ["incremental", "minimal", "stub"]) {
    const file = dir + "/module.wasm";
    execFileSync("node_modules/.bin/asc", [
      "transform/__tests__/public-buffer-fixture.ts", "--config", "none",
      "--runtime", runtime, "--exportRuntime", "-O3", ...flags, "-o", file,
    ]);
    const { instance: { exports: api } } = await WebAssembly.instantiate(
      readFileSync(file), { env: { abort() { throw Error("abort"); } } },
    );
    const ptr = api.__pin(api.allocate(3));
    const bytes = new DataView(api.memory.buffer);
    assert.equal(bytes.getUint32(ptr - 4, true), 48);
    assert.equal(bytes.getBigInt64(ptr + 32, true), 7n);
    assert.equal(bytes.getBigInt64(ptr + 40, true), 13n);
    bytes.setBigInt64(ptr + 24, -77n, true);
    api.__collect();
    assert.equal(api.read(ptr, 1), -77n);
    api.update(ptr, 0);
    assert.equal(bytes.getBigInt64(ptr, true), 21n);
    assert.equal(bytes.getBigInt64(ptr + 8, true), 34n);
    assert.equal(api.identity(ptr), ptr);
    assert.throws(() => api.read(ptr, 3));
    api.__unpin(ptr);
  }
}
// A caller can pass either producer's pointer to any consumer. One unsupported
// producer must keep the whole interface on a mutually compatible representation.
const opaqueFixture = dir + "/opaque.ts";
writeFileSync(opaqueFixture, readFileSync("transform/__tests__/public-buffer-fixture.ts", "utf8") + `
export function literal(): StaticArray<v128> {
  return [i64x2(55, 89)];
}
`);
execFileSync("node_modules/.bin/asc", [opaqueFixture, "--config", "none",
  "--transform", "./transform", "-O3", "-o", dir + "/opaque.wasm"]);
const { instance: { exports: opaque } } = await WebAssembly.instantiate(
  readFileSync(dir + "/opaque.wasm"), { env: { abort() { throw Error("abort"); } } },
);
assert.equal(opaque.read(opaque.allocate(1), 0), 13n);
assert.equal(opaque.read(opaque.identity(opaque.literal()), 0), 89n);
console.log("Exported vector buffers preserved inline bytes, identity and bounds across three runtimes.");
