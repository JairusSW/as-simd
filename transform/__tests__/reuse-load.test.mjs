import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

const out = "build/reuse-load-tests";
mkdirSync(out, { recursive: true });
async function compile(name, flags, enabled) {
  const file = out + "/" + name + ".wasm";
  execFileSync(
    "node_modules/.bin/asc",
    [
      "transform/__tests__/reuse-load-fixture.ts",
      "--config",
      "none",
      "--runtime",
      "stub",
      "-O3",
      ...flags,
      "-o",
      file,
    ],
    { env: { ...process.env, AS_SIMD_REUSE_LOADS: enabled, AS_SIMD_INTEGER_INDICES: "1" } },
  );
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(file), {
    env: {
      abort() {
        throw Error("AS abort");
      },
    },
  });
  return api;
}
const native = await compile("native", ["--enable", "simd"], "0");
const boxed = await compile("boxed", ["--transform", "./transform"], "0");
const reused = await compile("reused", ["--transform", "./transform"], "1");
for (const api of [native, boxed, reused]) {
  const p = api.buffer();
  const bytes = new Uint8Array(api.memory.buffer);
  bytes.fill(0, p, p + 64);
  bytes[p + 1] = 128;
  bytes.fill(128, p + 32, p + 48);
  assert.equal(api.retainInverted(p) >>> 0, 0xfffd0000);
  bytes.fill(0, p + 32, p + 48);
  assert.equal(api.escape(p, false), 2);
  assert.equal(api.escape(p, true), 2);
  assert.equal(api.escapeDefaultOnly(p), 2);
  assert.equal(api.recursive(p, 2), 2);
  assert.equal(api.snapshot(p, 4), 10);
  assert.throws(
    () => api.repeat(api.memory.buffer.byteLength - 16, 1),
    WebAssembly.RuntimeError,
  );
  const end = api.memory.buffer.byteLength;
  const before = bytes.slice(p, p + 16);
  assert.throws(
    () => api.orderedLoads(p, end - 9, 1),
    WebAssembly.RuntimeError,
  );
  assert.throws(() => api.scopedOffset(p, end-9, p, false), WebAssembly.RuntimeError);
  assert.equal(api.observed(), 0);
  assert.throws(() => api.indexedCopy(p, end - 9, 1), WebAssembly.RuntimeError);
  assert.deepEqual(bytes.slice(p, p + 16), before);
  api.indexedCopy(p + 16, -1, p + 1);
  assert.deepEqual(bytes.slice(p + 16, p + 32), before);
  const start = api.memory.buffer.byteLength;
  assert.equal(api.repeat(p, 100000), 100000);
  if (api === reused) assert.ok(api.memory.buffer.byteLength <= start + 65536);
  if (api === boxed) assert.ok(api.memory.buffer.byteLength > start + 65536);
}
console.log(
  "Non-escaping loop loads reuse one box; escaping and trapping loads preserve their values.",
);
