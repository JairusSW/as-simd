import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

const dir = "build/packed-prefix-independent";
mkdirSync(dir, { recursive: true });
const baseEnvironment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
function build(mode, features = []) {
  const name = `${dir}/${mode}-${features.length}.wasm`;
  const build = spawnSync("node_modules/.bin/asc", [
    "corpora/json-as/number-prefix/range-prefix.ts", "--config", "none", "-O3", "--transform", "./transform",
    ...features, "-o", name,
  ], { env: { ...baseEnvironment, AS_SIMD_JSON_NUMBER_PREFIX: mode, AS_SIMD_OPTIMIZE_DEBUG: "1" }, encoding: "utf8" });
  assert.equal(build.status, 0, build.stderr);
  return { bytes: readFileSync(name), log: build.stderr };
}

const baseline = build("0");
const modes = [baseline];
for (const mode of ["word", "peel"]) {
  const candidate = build(mode);
  assert.match(candidate.log, /at 2 bounded scans/);
  assert.notDeepEqual(candidate.bytes, baseline.bytes);
  modes.push(candidate);
}
const shared = ["--enable", "threads", "--sharedMemory", "--maximumMemory", "4"];
const sharedBaseline = build("0", shared);
assert.deepEqual(build("word", shared).bytes, sharedBaseline.bytes);

const variants = await Promise.all(modes.map(async ({ bytes }) => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes);
  const base = api.memory.grow(2) * 65536;
  return { api, base, view: new DataView(api.memory.buffer) };
}));

function verify(start, input) {
  const outcomes = variants.map(({ api, base, view }) => {
    const ptr = base + start;
    for (const [i, tag] of input.entries()) {
      const pos = ptr + 2 + 2 * i;
      if (pos + 2 <= view.byteLength) view.setUint16(pos, tag, true);
    }
    return ["scalar", "paired"].map(kernel => {
      try {
        return api[kernel](ptr);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        return "trap";
      }
    });
  });
  for (const actual of outcomes.slice(1)) assert.deepEqual(actual, outcomes[0]);
}
for (let lane = 0; lane < 4; ++lane) {
  const tags = [0xa022, 0xa023, 0xa028, 0xa029];
  for (let tag = 0; tag < 65536; ++tag) {
    tags[lane] = tag;
    verify(37, tags);
  }
}
for (const edge of [65536, 131072]) {
  for (let offset = 1; offset <= 12; ++offset) {
    for (let lane = 0; lane < 5; ++lane) {
      const tags = Array.from({ length: 4 }, (_, i) => i === lane ? 0xffff : 0xa022);
      verify(edge - offset, tags);
    }
  }
}
verify(-2, [0xa022, 0xa023, 0xa024, 0xa025]);
console.log("Two independent range scanners preserve all UTF-16 values, live pairs, and trapping page edges.");
