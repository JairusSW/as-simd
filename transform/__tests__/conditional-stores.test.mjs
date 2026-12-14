import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import binaryen from "assemblyscript/binaryen";

const dir = "build/conditional-store-tests";
mkdirSync(dir, { recursive: true });
const file = dir + "/fixture.ts";
writeFileSync(file, `
export { lumaGate, pcmGate } from "../../corpora/lane-clamp/conditional-gates";
export { lumaLocal, pcmLocal } from "../../corpora/lane-clamp/conditional-locals";

let trace = 0;
function mark(ptr: usize, digit: i32): usize {
  trace = trace * 10 + digit;
  return ptr;
}
export function effects(): i32 { return trace; }

export function selectBlock(dst: usize, a: usize, b: usize, which: bool): void {
  trace = 0;
  v128.store(mark(dst, 1), mark(usize(which), 2) != 0
    ? i8x16.add_sat_u(v128.load(a), i8x16.splat(24))
    : i8x16.sub_sat_u(v128.load(b), i8x16.splat(24)), 16);
}

export function selectLocal(dst: usize, a: usize, b: usize, which: bool): void {
  trace = 0;
  const selected = mark(usize(which), 1) != 0 ? v128.load(a) : v128.load(b);
  v128.store(mark(dst, 2), i8x16.add_sat_u(selected, i8x16.splat(24)));
}
`);

const exports = [];
const kernels = ["lumaGate", "pcmGate", "lumaLocal", "pcmLocal"];
for (const [name, feature, lowering] of [
  ["native", "--enable", "0"],
  ["prior", "--disable", "0"],
  ["packed", "--disable", "1"],
]) {
  const wasm = dir + "/" + name + ".wasm";
  const wat = dir + "/" + name + ".wat";
  execFileSync("node", [
    "node_modules/assemblyscript/bin/asc.js", file, "--config", "none",
    feature, "simd", "-O3", "--exportRuntime", "--transform", "./transform", "-o", wasm, "-t", wat,
  ], { env: { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8",
    AS_SIMD_WORD_CONDITIONAL_STORES: lowering, AS_SIMD_WORD_CONDITIONAL_LOCALS: lowering,
    AS_SIMD_WORD_IMMEDIATE_OFFSETS: "1" } });
  const { instance } = await WebAssembly.instantiate(readFileSync(wasm), {
    env: { abort() { throw Error("abort"); } },
  });
  exports.push(instance.exports);
  if (name === "native") continue;
  const text = readFileSync(wat, "utf8");
  for (const gate of kernels) {
    const body = new RegExp(`^ \\(func \\$\\S*/${gate} [^]*?\\n \\)`, "m").exec(text)?.[0] ?? "";
    assert.ok(body, gate);
    if (name === "prior") assert.match(body, /call \S*\/__new/, gate);
    else {
      assert.doesNotMatch(body, /call \S*\/__new/, gate);
      assert.match(body, /i64\.store/, gate);
    }
  }
}

const snapshots = exports.map(api => {
  const space = api.__pin(api.__new(512, 1));
  const a = space + 1, b = space + 130, dst = space + 263;
  let bytes = new Uint8Array(api.memory.buffer);
  for (let i = 0; i < 512; i++) bytes[space + i] = i * 109 + (i >> 2);
  const result = [];
  for (const gate of kernels) {
    api[gate](dst, a, b, 7);
    bytes = new Uint8Array(api.memory.buffer);
    result.push(bytes.slice(dst, dst + 112));
    api[gate](a + 3, a, b, 7);
    bytes = new Uint8Array(api.memory.buffer);
    result.push(bytes.slice(a, a + 115));
  }
  for (const choose of [0, 1]) {
    const oob = api.memory.buffer.byteLength + 65536;
    api.selectBlock(dst, choose ? a : oob, choose ? oob : b, choose);
    bytes = new Uint8Array(api.memory.buffer);
    assert.equal(api.effects(), 12);
    result.push(bytes.slice(dst, dst + 32));
    assert.throws(() => api.selectBlock(dst, oob, oob, choose), WebAssembly.RuntimeError);
    assert.equal(api.effects(), 12);
    bytes = new Uint8Array(api.memory.buffer);
    assert.deepEqual(bytes.slice(dst, dst + 32), result.at(-1));
    // Put the trapping destination beyond the runtime allocator's metadata.
    api.memory.grow(1);
    bytes = new Uint8Array(api.memory.buffer);
    const guard = bytes.length - 24;
    const before = bytes.slice(guard);
    assert.throws(() => api.selectBlock(guard, a, b, choose), WebAssembly.RuntimeError);
    assert.equal(api.effects(), 12);
    bytes = new Uint8Array(api.memory.buffer);
    assert.deepEqual(bytes.slice(guard), before);
    api.selectLocal(dst, choose ? a : oob, choose ? oob : b, choose);
    bytes = new Uint8Array(api.memory.buffer);
    assert.equal(api.effects(), 12);
    result.push(bytes.slice(dst, dst + 16));
    assert.throws(() => api.selectLocal(dst, oob, oob, choose), WebAssembly.RuntimeError);
    assert.equal(api.effects(), 1);
  }
  return result;
});
for (const outputs of snapshots.slice(1)) assert.deepEqual(outputs, snapshots[0]);

for (const name of ["prior", "packed"]) {
  const module = binaryen.readBinary(readFileSync(dir + "/" + name + ".wasm"));
  try {
    module.setFeatures(binaryen.Features.All);
    const allocator = module.getFunction(binaryen.getExportInfo(module.getExport("__new")).value);
    const { body } = binaryen.getFunctionInfo(allocator);
    module.addGlobal("allocations", binaryen.i64, true, module.i64.const(0n));
    module.addGlobalExport("allocations", "allocations");
    const add = module.i64.add(module.global.get("allocations", binaryen.i64), module.i64.const(1n));
    const increment = module.global.set("allocations", add);
    binaryen._BinaryenFunctionSetBody(allocator, module.block(null, [increment, body], binaryen.i32));
    assert.ok(module.validate());
    const { instance: { exports: api } } = await WebAssembly.instantiate(module.emitBinary(), {
      env: { abort() { throw Error("abort"); } },
    });
    const bytes = 65536;
    const start = api.__pin(api.__new(bytes * 3, 1));
    for (const gate of kernels) {
      const before = api.allocations.value;
      api[gate](start + bytes * 2, start, start + bytes, bytes / 16);
      const count = api.allocations.value - before;
      if (name === "packed") assert.equal(count, 0n, gate);
      else assert.ok(count > 0n, gate);
      console.log(`${name} ${gate} allocated ${count} objects per 64 KiB.`);
    }
  } finally {
    module.dispose();
  }
}
console.log("Conditional stores preserve lazy loads, address order, offsets, overlap and traps.");
