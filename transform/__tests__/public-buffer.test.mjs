import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { ASTBuilder, Parser } from "assemblyscript/dist/assemblyscript.js";
import { buildProofText } from "../lib/source-tree.js";
import { fp4Source } from "../lib/fp4.js";
import { scheduleJsonCloseRuns } from "../lib/json-close-runs.js";
import { scheduleJsonShortKeys } from "../lib/json-short-keys.js";

const proofFixture = readFileSync("transform/__tests__/public-buffer-fixture.ts", "utf8");
const proofParser = new Parser();
proofParser.parseFile(proofFixture, "ordinary.ts", false);
assert.throws(() => ASTBuilder.build(proofParser.sources[0]));
assert.equal(buildProofText(proofParser.sources[0]), undefined);
for (const [name, check] of [
  ["fp4WordDot", parser => fp4Source(parser)],
  ["skipCheckedValue", parser => scheduleJsonCloseRuns(parser, false)],
  ["plainKeyEnd", parser => scheduleJsonShortKeys(parser)],
]) {
  const parser = new Parser();
  parser.parseFile(proofFixture.replace("function literal(", `function ${name}(`),
    "package/assembly/deserialize/cursor.ts", false);
  assert.equal(check(parser), name === "fp4WordDot" ? undefined : false,
    `${name} should skip an unprintable proof candidate`);
}

const dir = "build/transform-tests/public-buffer";
mkdirSync(dir, { recursive: true });
for (const name of ["fp4WordDot", "skipCheckedValue", "plainKeyEnd"]) {
  const source = `${dir}/proof-${name}.ts`;
  const module = `${dir}/proof-${name}.wasm`;
  writeFileSync(source, proofFixture.replace("function literal(", `function ${name}(`));
  execFileSync("node_modules/.bin/asc", [source, "--config", "none", "--enable", "simd",
    "-O3", "--transform", "./transform", "-o", module], {
    env: { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8" },
  });
  const { instance: { exports: api } } = await WebAssembly.instantiate(
    readFileSync(module), { env: { abort() { throw Error("abort"); } } },
  );
  assert.equal(api.stride.value, 16);
}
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
    assert.equal(api.stride.value, 16);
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
    const literal = api.__pin(api.literal(true));
    assert.equal(bytes.getUint32(literal - 4, true), 48);
    assert.equal(bytes.getBigInt64(literal, true), 55n);
    assert.equal(api.read(literal, 1), 0n);
    assert.equal(api.read(literal, 2), 21n);
    api.update(literal, 2);
    assert.equal(bytes.getBigInt64(literal + 40, true), 34n);
    assert.equal(api.read(api.literal(false), 0), 34n);
    for (const [begin, end, count] of [[-2, 3, 2], [3, 1, 0], [-100, 100, 3]]) {
      const second = api.staticCopy(literal, begin, end);
      assert.equal(bytes.getUint32(second - 4, true), 16 * count);
      if (count) assert.equal(api.read(second, 0), api.read(literal, count === 2 ? 1 : 0));
      const copy = api.__pin(api.copied(literal, begin, end));
      assert.notEqual(copy, literal);
      assert.equal(bytes.getUint32(copy - 4, true), 16 * count);
      if (count) {
        const first = count === 2 ? 1 : 0;
        assert.equal(api.read(copy, 0), api.read(literal, first));
        api.update(copy, 0);
        assert.notEqual(api.read(copy, 0), api.read(literal, first));
      }
      api.__collect();
      api.__unpin(copy);
    }
    const slicedLiteral = api.staticLiteral();
    assert.equal(bytes.getUint32(slicedLiteral - 4, true), 16);
    assert.equal(api.read(slicedLiteral, 0), 17n);
    api.__unpin(literal);
    const long = api.longLiteral();
    assert.equal(bytes.getUint32(long - 4, true), 17 * 16);
    assert.equal(api.read(long, 8), 0n);
    assert.equal(api.read(long, 16), 5n);
    const scratch = api.__pin(api.allocate(1));
    bytes.setInt32(scratch, 0, true);
    const ordered = api.orderedLiteral(scratch);
    assert.equal(bytes.getInt32(scratch, true), 123);
    assert.deepEqual([0, 16, 32].map(i => bytes.getInt32(ordered + i, true)), [1, 2, 3]);
    api.__unpin(scratch);
    const left = api.__pin(api.literal(true));
    const right = api.__pin(api.literal(false));
    const trace = api.__pin(api.allocate(1));
    new DataView(api.memory.buffer).setInt32(trace, 0, true);
    const empty = api.__pin(api.allocate(0));
    for (const [join, high] of [
      [() => api.joined(left, right), [89n, 0n, 21n, 34n]],
      [() => api.joinedInferred(left, right), [89n, 0n, 21n, 34n]],
      [() => api.joinedStatic(left, right), [89n, 0n, 21n, 34n, 34n]],
      [() => api.joinedInOrder(trace, left, right), [89n, 0n, 21n, 34n]],
      [() => api.joined(empty, right), [34n]],
      [() => api.joined(left, empty), [89n, 0n, 21n]],
      [() => api.joined(right, right), [34n, 34n]],
      [() => api.joined(empty, empty), []],
    ]) {
      const result = api.__pin(join());
      assert.notEqual(result, left);
      assert.notEqual(result, right);
      api.__collect();
      const live = new DataView(api.memory.buffer);
      assert.equal(live.getUint32(result - 4, true), high.length * 16);
      assert.deepEqual(high.map((_, i) => live.getBigInt64(result + i * 16 + 8, true)), high);
      if (high.length) api.update(result, 0);
      assert.equal(api.read(left, 0), 89n);
      assert.equal(api.read(right, 0), 34n);
      api.__unpin(result);
    }
    assert.equal(new DataView(api.memory.buffer).getInt32(trace, true), 12);
    for (const input of [empty, trace, right, left]) api.__unpin(input);
  }
}
// Pass arrays through inferred and explicit generic calls, then read the
// actual exported memory rather than relying on matching internal consumers.
const baseFixture = readFileSync("transform/__tests__/public-buffer-fixture.ts", "utf8");
const unrelatedSource = dir + "/unrelated-blake-name.ts";
writeFileSync(unrelatedSource, baseFixture + "\nfunction compress2Chunks(): void {}\n");
const unrelatedModule = dir + "/unrelated-blake-name.wasm";
execFileSync("node_modules/.bin/asc", [unrelatedSource, "--config", "none", "--enable", "simd",
  "-O3", "--transform", "./transform", "-o", unrelatedModule], {
  env: { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "jsc", AS_SIMD_BLAKE_PAIR: "1" },
});
const { instance: { exports: unrelatedApi } } = await WebAssembly.instantiate(
  readFileSync(unrelatedModule), { env: { abort() { throw Error("abort"); } } },
);
assert.equal(unrelatedApi.stride.value, 16);
const coincidentDir = dir + "/coincident-name";
mkdirSync(coincidentDir, { recursive: true });
const coincidentSource = coincidentDir + "/poly1305.ts";
writeFileSync(coincidentSource, baseFixture);
const coincidentModule = dir + "/coincident-name.wasm";
execFileSync("node_modules/.bin/asc", [coincidentSource, "--config", "none", "--enable", "simd",
  "-O3", "--transform", "./transform", "-o", coincidentModule], {
  env: { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8" },
});
const { instance: { exports: coincidentApi } } = await WebAssembly.instantiate(
  readFileSync(coincidentModule), { env: { abort() { throw Error("abort"); } } },
);
assert.equal(coincidentApi.stride.value, 16);
// Raw hosts allocate typed buffers with __new and the module's published ID.
// RTTI encodes the native 16-byte stride and indicates pointer-free elements.
const idSource = dir + "/runtime-id.ts";
writeFileSync(idSource, baseFixture + "\nexport const vectorId: u32 = idof<StaticArray<v128>>();\n");
for (const runtime of ["incremental", "minimal", "stub"]) {
  let nativeTypeInfo;
  for (const flags of [["--enable", "simd"], ["--disable", "simd", "--transform", "./transform"]]) {
    const file = dir + "/runtime-id.wasm";
    execFileSync("node_modules/.bin/asc", [idSource, "--config", "none", "--runtime", runtime,
      "--exportRuntime", "-O3", ...flags, "-o", file]);
    const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file),
      { env: { abort() { throw Error("abort"); } } });
    const bytes = new DataView(api.memory.buffer);
    const id = api.vectorId.value;
    const info = bytes.getUint32(api.__rtti_base.value + 4 + id * 4, true);
    if (flags[0] === "--enable") nativeTypeInfo = info;
    assert.equal(info, nativeTypeInfo);
    const host = api.__pin(api.__new(48, id));
    bytes.setBigInt64(host + 40, -91n, true);
    api.__collect();
    assert.equal(api.read(host, 2), -91n);
    for (const allocate of [
      () => api.allocate(3), () => api.staticCopy(host, 0, 3),
      () => api.joined(host, api.allocate(0)),
    ]) {
      const ptr = allocate();
      assert.equal(bytes.getUint32(ptr - 8, true), id);
      assert.equal(bytes.getUint32(ptr - 4, true), 48);
    }
    api.__unpin(host);
  }
}
// Inferred Array results retain their growable collection ABI.
const mixedConcat = dir + "/mixed-concat";
writeFileSync(mixedConcat + ".ts", `
  export function mixed(): i64 {
    const left = new StaticArray<v128>(1);
    left[0] = i64x2(1, 2);
    const right = [i64x2(3, 4)];
    const result = left.concat(right);
    result.push(i64x2(5, 6));
    return 100 * i64x2.extract_lane(result[0], 1) +
      10 * i64x2.extract_lane(result[1], 1) + i64x2.extract_lane(result[2], 1);
  }
`);
for (const flags of [["--enable", "simd"], ["--transform", "./transform"]]) {
  execFileSync("node_modules/.bin/asc", [mixedConcat + ".ts", "--config", "none", ...flags,
    "-O3", "-o", mixedConcat + ".wasm"]);
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(mixedConcat + ".wasm"),
    { env: { abort() { throw Error("abort"); } } });
  assert.equal(api.mixed(), 246n);
}
for (const transparent of [true, false]) {
  const file = dir + (transparent ? "/forwarded" : "/opaque");
  const body = transparent ? "return value;" : "assert(changetype<usize>(value)); return value;";
  writeFileSync(file + ".ts", baseFixture + `
    export function genericProducer(): StaticArray<v128> {
      const values = new StaticArray<v128>(1);
      values[0] = i64x2(55, 89);
      return forward<StaticArray<v128>>(forward(values));
    }
    function forward<T>(value: T): T { ${body} }
    export function scalarForward(): i32 { return forward<i32>(21); }
  `);
  execFileSync("node_modules/.bin/asc", [file + ".ts", "--config", "none",
    "--transform", "./transform", "-O3", "-o", file + ".wasm"]);
  const { instance: { exports: api } } = await WebAssembly.instantiate(
    readFileSync(file + ".wasm"), { env: { abort() { throw Error("abort"); } } },
  );
  const ptr = api.genericProducer();
  assert.equal(api.read(api.allocate(1), 0), 13n);
  assert.equal(api.read(api.identity(ptr), 0), 89n);
  assert.equal(api.scalarForward(), 21);
  if (transparent) {
    const view = new DataView(api.memory.buffer);
    assert.equal(view.getUint32(ptr - 4, true), 16);
    assert.equal(view.getBigInt64(ptr, true), 55n);
    assert.equal(view.getBigInt64(ptr + 8, true), 89n);
    view.setBigInt64(ptr + 8, -7n, true);
    assert.equal(api.read(ptr, 0), -7n);
  }
}
execFileSync("node_modules/.bin/asc", [
  "transform/__tests__/public-buffer-fixture.ts", "--config", "none", "--bindings", "esm",
  "--transform", "./transform", "-O3", "-o", dir + "/bound.wasm",
]);
const bound = await import(pathToFileURL(resolve(dir, "bound.js")).href);
for (const [buffer, index, expected] of [
  [bound.allocate(3), 0, 0n], [bound.allocate(3), 2, 13n],
  [bound.literal(true), 1, 0n], [bound.longLiteral(), 16, 5n],
]) {
  assert.equal(bound.read(buffer, index), expected);
  assert.equal(bound.read(bound.identity(buffer), index), expected);
}
const independent = bound.copied(bound.literal(true), -2, 3);
assert.equal(bound.read(independent, 1), 21n);
console.log("Exported vector buffers preserved inline bytes, identity and bounds across three runtimes.");

writeFileSync(dir + "/types.ts", `
export type Block = v128;
export type Fixed = StaticArray<Block>;
export type Growable = Array<Block>;
`);
writeFileSync(dir + "/producer.ts", `
import { Block, Fixed, Growable } from "./types";
export function fixed(): Fixed { return new StaticArray<Block>(2); }
export function literal(): Fixed { return [i64x2(5, 8)]; }
export function growable(present: bool): Growable | null {
  if (!present) return null;
  const buffer = new Array<Block>(2);
  buffer[1] = i64x2(13, 21);
  return buffer;
}
export function nested(): Array<Fixed | null> {
  return [new StaticArray<Block>(2), null, literal()];
}
export function lane(block: Block): i64 { return i64x2.extract_lane(block, 1); }
`);
writeFileSync(dir + "/forward.ts", 'export * from "./producer";');
writeFileSync(dir + "/entry.ts", `
export * from "./forward";
export { fixed as anotherName } from "./producer";
`);
execFileSync("node_modules/.bin/asc", [dir + "/entry.ts", "--config", "none",
  "--bindings", "esm", "--transform", "./transform", "-O3", "-o", dir + "/aliases.wasm"]);
const aliases = await import(pathToFileURL(resolve(dir, "aliases.js")).href);
assert.deepEqual(aliases.anotherName().map(value => aliases.lane(value)), [0n, 0n]);
assert.equal(aliases.lane(aliases.literal()[0]), 8n);
assert.equal(aliases.growable(false), null);
assert.deepEqual(aliases.growable(true).map(value => aliases.lane(value)), [0n, 21n]);
const nested = aliases.nested();
assert.deepEqual(nested.map(row => row && row.map(value => aliases.lane(value))), [[0n, 0n], null, [8n]]);
