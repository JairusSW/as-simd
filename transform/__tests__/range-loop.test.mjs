import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const dir = "build/range-loop-tests";
mkdirSync(dir, { recursive: true });
const cases = [
  ["windowEnd", -256, 64],
  ["windowEnd", 33, 48],
  ["windowEnd", 33, 49],
  ["windowEnd", 2147483640, -2147483521],
  ["windowEnd", 2147483430, 2147483620],
  ["unsignedWindowEnd", 0xfffffff8, 127],
  ["unsignedWindowEnd", 0xfffffe10, 0xffffffde],
  ["unsignedWindowEnd", 1, 17],
  ["updateLanes", 1, 240],
  ["updateLanes", -31, 99],
  ["gain", 0, 0],
  ["gain", 35, 2],
  ["gain", -192, 32],
  ["gain", -73, 86],
  ["gain", -2147483648, -2147483371],
  ["gain", 2147483400, 2147483610],
  ["addInclusive", 17, 3],
  ["addInclusive", 0, 0],
  ["addInclusive", 1, 12],
  ["addInclusive", 4294966800, 4294967200],
];
const variants = [];
for (const factor of [0, 2, 4, 8, 16]) {
  const prefix = dir + "/" + factor;
  execFileSync(
    "node_modules/.bin/asc",
    [
      "transform/__tests__/range-loop-fixture.ts",
      "--config",
      "none",
      "--enable",
      "simd",
      "-O3",
      ...(factor ? ["--transform", "./transform"] : []),
      "-o",
      prefix + ".wasm",
      "-t",
      prefix + ".wat",
    ],
    {
      env: {
        ...process.env,
        AS_SIMD_TARGET: "x64",
        AS_SIMD_UNROLL: "1",
        AS_SIMD_UNROLL_FACTOR: String(factor),
      },
    },
  );
  if (factor) {
    const wat = readFileSync(prefix + ".wat", "utf8");
    const offset = wat.indexOf(
      "(func $transform/__tests__/range-loop-fixture/updateLanes ",
    );
    assert.notEqual(offset, -1);
    assert.match(wat.slice(offset).split("\n (func ")[0], /-as-simd-bulk/);
  }
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(prefix + ".wasm"));
  variants.push({ api, base: api.memory.grow(1) * 65536 });
}
for (const [fn, start, end] of cases) {
  const outputs = variants.map(({ api, base }) => {
    const memory = new Uint8Array(api.memory.buffer, base, 1024);
    for (let i = 0; i < memory.length; i++) memory[i] = i * 89;
    const index =
      fn === "addInclusive"
        ? api[fn](base, start, end)
        : api[fn](base + 3, base, start, end);
    return [index, memory.slice()];
  });
  for (const output of outputs.slice(1)) assert.deepEqual(output, outputs[0]);
}
console.log(
  "Range loops agree for signed and unsigned bounds, overlapping memory and all unroll factors.",
);

for (const name of ["copyStreams", "movingBase"]) {
  for (const [dst, src, start, blocks] of [
    [35, 38, -32, 0],
    [35, 38, -32, 1],
    [35, 38, -32, 21],
    [30, 17, 8, 64],
    [17, 30, 8, 64],
    [517, 133, 47, 17],
    [650, 65510, 0, 8],
    [65515, 70, 0, 8],
  ]) {
    const results = variants.map(({ api, base }) => {
      const memory = new Uint8Array(api.memory.buffer, base, 65536);
      for (let i = 0; i < memory.length; i++)
        memory[i] = (i * 47 + (i % 17)) & 255;
      let result;
      try {
        result = api[name](base + dst, base + src, start, blocks);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        result = "trap";
      }
      return [result, memory.slice()];
    });
    for (const result of results.slice(1))
      assert.deepEqual(result, results[0], name);
  }
}
console.log(
  "Stream cursors preserved wrapping offsets, moving bases, overlap and writes before traps.",
);

const indexedSource = "corpora/word-indexed/native-range-kernels.ts";
const indexedFlags = [indexedSource, "--config", "none", "--enable", "simd", "--runtime", "stub",
  "--initialMemory", "8", "--maximumMemory", "8", "-O3"];
const indexedPlain = dir + "/indexed-plain.wasm";
const indexedAuto = dir + "/indexed-auto.wasm";
const indexedWat = dir + "/indexed-auto.wat";
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
execFileSync("node_modules/.bin/asc", [...indexedFlags, "-o", indexedPlain], { env });
execFileSync("node_modules/.bin/asc", [...indexedFlags, "--transform", "./transform", "-o", indexedAuto, "-t", indexedWat],
  { env: { ...env, AS_SIMD_NATIVE_INDEXED_STREAMS: "1" } });
const indexedFunctions = readFileSync(indexedWat, "utf8").split(/^ \(func /m);
const indexedBody = name => indexedFunctions.find(part => part.startsWith(`$${indexedSource.slice(0, -3)}/${name} `));
assert.match(indexedBody("rangeGuardedDifference"), /\bloop \$[^\n]*while-/);
assert.match(indexedBody("rangeShadowedMagnitude"), /\bloop \$[^\n]*for-loop/);
execFileSync(process.execPath, ["corpora/word-indexed/check-ranges.mjs", indexedPlain, indexedAuto], { stdio: "inherit" });

const shadowBody = `(dst: usize, src: usize, first: i32, end: i32): void {
  for (let i: i32 = first; i < end; ++i) {
    const offset = usize(i) << 4;
    v128.store(dst + offset, i16x8.abs(v128.load(src + offset)));
  }
}`;
for (const [name, input] of [
  ["alias", `type i32 = i64; export function run${shadowBody}`],
  ["generic", `function indexed<i32>${shadowBody}
    export function run(dst: usize, src: usize, first: i64, end: i64): void {
      indexed<i64>(dst, src, first, end);
    }`],
]) {
  const source = `${dir}/shadowed-index-${name}.ts`;
  const wasm = `${dir}/shadowed-index-${name}.wasm`;
  writeFileSync(source, input);
  execFileSync("node_modules/.bin/asc",
    [source, ...indexedFlags.slice(1), "--transform", "./transform", "-o", wasm],
    { env: { ...env, AS_SIMD_TARGET: "x64" } });
  const { instance: { exports: shadowed } } = await WebAssembly.instantiate(readFileSync(wasm));
  const bytes = new Uint8Array(shadowed.memory.buffer);
  const lastVector = bytes.length - 16;
  bytes.fill(255, lastVector);
  assert.throws(() => shadowed.run(1024, lastVector, 0n, 1n << 32n), WebAssembly.RuntimeError, name);
  assert.deepEqual(bytes.slice(1024, 1040), Uint8Array.from({ length: 16 }, (_, byte) => 1 - byte % 2), name);
  assert.deepEqual(bytes.slice(1040, 1056), new Uint8Array(16), name);
}
