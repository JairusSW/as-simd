import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

const out = "build/bulk-memory-tests";
mkdirSync(out, { recursive: true });
function compile(name, flags, src = "corpora/bulk-memory/plain.ts", simd = true, reverseWords = true,
  forwardWords = false, equalInputs = false, aliasSchedule = "branch", bitwise = equalInputs ? "1" : "0", extraEnv = {}) {
  const path = out + "/" + name;
  execFileSync(
    "node_modules/.bin/asc",
    [
      src,
      "--config",
      "none",
      simd ? "--enable" : "--disable",
      "simd",
      "-O3",
      ...flags,
      "-o",
      path + ".wasm",
      "-t",
      path + ".wat",
    ],
    {
      env: { ...process.env, AS_SIMD_TARGET: "x64", AS_SIMD_BULK_MEMORY: "1",
        AS_SIMD_BYTE_INDEX_BULK: "1", AS_SIMD_REVERSE_BULK: "1",
        AS_SIMD_REVERSE_WORD_BULK: reverseWords ? "1" : "0", AS_SIMD_PATTERN_FILL: "1",
        AS_SIMD_PATTERN_WORD_FILL: reverseWords ? "1" : "0",
        AS_SIMD_FORWARD_WORD_BULK: forwardWords ? "1" : "0", AS_SIMD_BULK_EQUAL_INPUTS: equalInputs ? "1" : "0",
        AS_SIMD_BULK_EQUAL_BITWISE: bitwise, AS_SIMD_NATIVE_ALIAS_SCHEDULE: aliasSchedule, ...extraEnv },
    },
  );
  return readFileSync(path + ".wat", "utf8");
}
compile("plain", []);
const flags = ["--transform", "./transform"];
const repeatEnv = { AS_SIMD_REPEAT_COPY: "1" };
const tileEnv = { AS_SIMD_REPEAT_COPY: "tile" };
const adaptiveEnv = { AS_SIMD_REPEAT_COPY: "adaptive" };
const maskFixture = "corpora/bulk-memory/equal-bitwise.ts";
compile("mask-plain", [], maskFixture);
const wordMaskEnv = {
  AS_SIMD_WORD_UNARY_STREAM: "4", AS_SIMD_WORD_INDEXED_STREAMS: "1",
  AS_SIMD_WORD_EQUAL_INPUTS: "1", AS_SIMD_WORD_WIDE_MAPS: "selected",
};
const maskScalarSelected = compile("mask-scalar-selected", flags, maskFixture, false, true, false, false, "branch", "0", wordMaskEnv);
assert.ok(maskScalarSelected.split("\n (func ").some(func =>
  func.startsWith("$corpora/bulk-memory/equal-bitwise/unmaskedLive (") && func.includes("memory.fill")));
const maskControl = compile("mask-control", flags, maskFixture, true, true, false, false, "branch", "1");
const maskTree = compile("mask-tree", flags, maskFixture, true, true, false, false, "branch", "tree");
const maskRepeat = compile("mask-repeat", flags, maskFixture, true, true, false, false, "branch", "tree", repeatEnv);
assert.match(maskRepeat, /loop \$[^\n]*as-simd-repeat-copy/);
assert.match(compile("mask-tile", flags, maskFixture, true, true, false, false, "branch", "tree", tileEnv), /i32\.clz/);
const wordMaskRepeat = compile("word-mask-repeat", flags, maskFixture, false, true, false, false, "branch", "0", {
  ...wordMaskEnv, ...repeatEnv,
});
assert.ok((wordMaskRepeat.match(/memory\.copy/g)?.length ?? 0) >
  (maskScalarSelected.match(/memory\.copy/g)?.length ?? 0));
for (const [name, instruction] of [
  ["composite", "memory.copy"], ["maskedChange", "memory.fill"], ["unmaskedChanges", "memory.fill"],
]) {
  const body = wat => wat.split("\n (func ").find(func =>
    func.startsWith(`$corpora/bulk-memory/${name === "unmaskedChanges" ? "mask-alias-wide" : "mask-alias"}/${name} (`));
  assert.ok(body(maskTree)?.includes(instruction), name);
  assert.ok(!body(maskControl)?.includes(instruction), name);
}
execFileSync(process.execPath, [
  "corpora/bulk-memory/check-equal-bitwise.mjs",
  out + "/mask-plain.wasm", out + "/mask-control.wasm", out + "/mask-tree.wasm", out + "/mask-scalar-selected.wasm",
  out + "/mask-repeat.wasm", out + "/word-mask-repeat.wasm", out + "/mask-tile.wasm",
], { stdio: "inherit" });
const equalFixture = "transform/__tests__/equal-input-fixture.ts";
compile("equal-plain", [], equalFixture);
assert.match(compile("equal-auto", flags, equalFixture, true, true, false, true), /memory\.fill/);
const equalOutlined = compile("equal-outline", flags, equalFixture, true, true, false, true, "outline");
assert.match(equalOutlined, /call \$as-simd\.equal-input-fill/);
assert.match(equalOutlined, /call \$as-simd\.equal-input-copy/);
const equalRepeat = compile("equal-repeat", flags, equalFixture, true, true, false, true, "outline", "0", repeatEnv);
assert.match(equalRepeat, /loop \$as-simd\.equal-input-copy-as-simd-repeat-copy/);
assert.match(compile("equal-tile", flags, equalFixture, true, true, false, true, "outline", "0", tileEnv), /i32\.clz/);
const equalIsolated = compile("equal-isolate", flags, equalFixture, true, true, false, true, "isolate");
assert.match(equalIsolated, /call \$[^\n]*terminalBlend\.as-simd-dense/);
assert.doesNotMatch(equalIsolated, /call \$[^\n]*postLoopStore\.as-simd-dense/);
for (const [name, extra] of [
  ["equal-shared", ["--enable", "threads", "--sharedMemory", "--maximumMemory", "8"]],
  ["equal-no-bulk", ["--disable", "bulk-memory"]],
]) {
  const options = [...flags, ...extra];
  assert.equal(compile(name, options, equalFixture, true, true, false, true),
    compile(name + "-control", options, equalFixture));
}
execFileSync(process.execPath, [
  "corpora/stream-order/traps.mjs", "--large-groups", "--equal-inputs",
  out + "/equal-plain.wasm", out + "/equal-auto.wasm", out + "/equal-outline.wasm", out + "/equal-isolate.wasm",
  out + "/equal-repeat.wasm", out + "/equal-tile.wasm",
], { stdio: "inherit" });
const forwardFixture = "corpora/bulk-memory/forward.ts";
const allocatedFlags = [...flags, "--exportRuntime"];
compile("forward-native", ["--exportRuntime"], forwardFixture);
const forwardControl = compile("forward-control", allocatedFlags, forwardFixture, false);
const forwardAuto = compile("forward-auto", allocatedFlags, forwardFixture, false, true, true);
const nativeRepeat = compile("forward-native-repeat", allocatedFlags, forwardFixture, true,
  true, false, false, "branch", "0", repeatEnv);
const wordRepeat = compile("forward-word-repeat", allocatedFlags, forwardFixture, false,
  true, true, false, "branch", "0", repeatEnv);
const nativeTile = compile("forward-native-tile", allocatedFlags, forwardFixture, true,
  true, false, false, "branch", "0", tileEnv);
const wordTile = compile("forward-word-tile", allocatedFlags, forwardFixture, false,
  true, true, false, "branch", "0", tileEnv);
const nativeAdaptive = compile("forward-native-adaptive", allocatedFlags, forwardFixture, true,
  true, false, false, "branch", "0", adaptiveEnv);
const wordAdaptive = compile("forward-word-adaptive", allocatedFlags, forwardFixture, false,
  true, true, false, "branch", "0", adaptiveEnv);
assert.match(nativeRepeat, /loop \$[^\n]*as-simd-repeat-copy/);
assert.equal(wordRepeat.match(/memory\.copy/g)?.length, 6);
assert.match(nativeTile, /i32\.clz/);
assert.match(wordTile, /i32\.const 16384/);
assert.match(nativeAdaptive, /loop \$[^\n]*as-simd-repeat-copy-tile/);
assert.match(nativeAdaptive, /i32\.const 262144/);
assert.match(wordAdaptive, /i32\.const 262144/);
assert.equal(forwardAuto.match(/memory\.copy/g)?.length, 3);
assert.equal(forwardAuto.match(/memory\.fill/g)?.length, (forwardControl.match(/memory\.fill/g)?.length ?? 0) + 1);
for (const [name, extra] of [
  ["forward-shared", ["--enable", "threads", "--sharedMemory", "--maximumMemory", "8"]],
  ["forward-no-bulk", ["--disable", "bulk-memory"]],
]) {
  const options = [...allocatedFlags, ...extra];
  assert.equal(compile(name, options, forwardFixture, false, false, true),
    compile(name + "-control", options, forwardFixture, false, false));
}
execFileSync(process.execPath, [
  "corpora/bulk-memory/check-forward.mjs", out + "/forward-native.wasm",
  out + "/forward-control.wasm", out + "/forward-auto.wasm",
  out + "/forward-native-repeat.wasm", out + "/forward-word-repeat.wasm",
  out + "/forward-native-tile.wasm", out + "/forward-word-tile.wasm",
  out + "/forward-native-adaptive.wasm", out + "/forward-word-adaptive.wasm",
], { stdio: "inherit" });
const reverseFixture = "corpora/bulk-memory/reverse.ts";
const reverseOptions = ["--use", "HAND=0"];
compile("reverse-plain", reverseOptions, reverseFixture);
const reverseWat = compile("reverse-auto", [...reverseOptions, ...flags], reverseFixture);
assert.equal(reverseWat.match(/memory\.copy/g)?.length, 3);
assert.equal(reverseWat.match(/memory\.fill/g)?.length, 1);
for (const [name, extra] of [
  ["reverse-shared", ["--enable", "threads", "--sharedMemory", "--maximumMemory", "8"]],
  ["reverse-no-bulk", ["--disable", "bulk-memory"]],
]) {
  assert.doesNotMatch(compile(name, [...reverseOptions, ...flags, ...extra], reverseFixture), /memory\.(?:copy|fill)/);
  const scalarFlags = [...reverseOptions, ...flags, ...extra];
  assert.equal(
    compile(name + "-scalar", scalarFlags, reverseFixture, false),
    compile(name + "-scalar-control", scalarFlags, reverseFixture, false, false),
  );
}
execFileSync(process.execPath, [
  "corpora/bulk-memory/check-reverse.mjs", out + "/reverse-plain.wasm", out + "/reverse-auto.wasm",
], { stdio: "inherit" });
const patternFixture = "corpora/bulk-memory/pattern.ts";
const patternOptions = ["--use", "HAND=0"];
compile("pattern-plain", patternOptions, patternFixture);
assert.equal(compile("pattern-auto", [...patternOptions, ...flags], patternFixture)
  .match(/memory\.copy/g)?.length, 4);
assert.equal(compile("pattern-words", [...patternOptions, ...flags], patternFixture, false)
  .match(/memory\.copy/g)?.length, 4);
for (const [name, extra] of [
  ["pattern-shared", ["--enable", "threads", "--sharedMemory", "--maximumMemory", "8"]],
  ["pattern-no-bulk", ["--disable", "bulk-memory"]],
])
  assert.doesNotMatch(compile(name, [...patternOptions, ...flags, ...extra], patternFixture), /memory\.(?:copy|fill)/);
execFileSync(process.execPath, [
  "corpora/bulk-memory/check-pattern.mjs", out + "/pattern-plain.wasm", out + "/pattern-auto.wasm",
], { stdio: "inherit" });
const changingWat = compile("pattern-changing", flags, "transform/__tests__/bulk-pattern-fixture.ts");
assert.doesNotMatch(changingWat, /memory\.(?:copy|fill)/);
const patternIndex = "transform/__tests__/bulk-pattern-index-fixture.ts";
compile("pattern-index-native", [], patternIndex);
assert.match(compile("pattern-index-words", flags, patternIndex, false), /memory\.copy/);
const patternIndexes = await Promise.all(["native", "words"].map(async mode => {
  const { instance } = await WebAssembly.instantiate(readFileSync(out + "/pattern-index-" + mode + ".wasm"), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  return instance.exports;
}));
for (const [first, end] of [[0, 256], [37, 294], [256, 4], [10, 266]]) {
  for (const api of patternIndexes) {
    const start = api.memory.grow(1) * 65536;
    const view = new DataView(api.memory.buffer, start);
    assert.equal(api.fillRange(start, first, end), Math.max(first, end));
    for (let block = 0; block < 300; block++)
      assert.equal(view.getUint32(block * 16, true), block >= first && block < end ? 0x190475ab : 0);
  }
}
const changing = await WebAssembly.instantiate(readFileSync(out + "/pattern-changing.wasm"));
const changingApi = changing.instance.exports;
const changingStart = changingApi.memory.grow(1) * 65536;
const changingView = new DataView(changingApi.memory.buffer, changingStart);
assert.equal(changingApi.changingBytes(changingStart, 1024), -1);
for (let block = 0; block < 1024; block++)
  assert.equal(changingView.getUint8(block * 16), (1023 - block) & 255);
assert.equal(changingApi.changingPixels(changingStart, 1024), -1);
for (let block = 0; block < 1024; block++)
  assert.equal(changingView.getUint32(block * 16, true), block);
const optimized = compile("auto", flags);
assert.match(optimized, /memory\.copy/);
assert.equal(optimized.match(/memory\.fill/g)?.length, 2);
for (const [name, extra] of [
  ["shared", ["--enable", "threads", "--sharedMemory", "--maximumMemory", "8"]],
  ["no-bulk", ["--disable", "bulk-memory"]],
]) {
  assert.doesNotMatch(
    compile(name, [...flags, ...extra]),
    /memory\.(?:copy|fill)/,
  );
}
execFileSync(
  process.execPath,
  [
    "corpora/bulk-memory/run.mjs",
    out + "/plain.wasm",
    out + "/auto.wasm",
    "--verify",
  ],
  { stdio: "inherit" },
);

const rangeFixture = "transform/__tests__/bulk-range-fixture.ts";
compile("range-plain", [], rangeFixture);
const rangeWat = compile("range-auto", flags, rangeFixture);
assert.match(rangeWat, /memory\.copy/);
assert.match(rangeWat, /memory\.fill/);
const inputs = Uint8Array.from({ length: 65536 }, (_, i) => i * 41 + (i >>> 8));
const instances = await Promise.all(
  ["range-plain", "range-auto"].map(async (name) => {
    const {
      instance: { exports: api },
    } = await WebAssembly.instantiate(readFileSync(out + "/" + name + ".wasm"));
    api.memory.grow(1);
    return api;
  }),
);
for (const delta of [-17, 0, 1, 1023, 1024, 1025, 4096, 65533]) {
  for (const [dst, src] of [
    [3, 57],
    [57, 3],
    [7, 7],
    [65472, 23],
    [29, 65472],
  ]) {
    for (const name of ["copy", "fill"]) {
      const results = instances.map((api) => {
        const bytes = new Uint8Array(api.memory.buffer);
        bytes.set(inputs);
        const p = name === "fill" ? dst : src;
        let result;
        try {
          result = api[name](dst, name === "fill" ? 243 : src, p + delta);
        } catch (err) {
          if (!(err instanceof WebAssembly.RuntimeError)) throw err;
          result = "trap";
        }
        return [result, Buffer.from(bytes)];
      });
      assert.deepEqual(results[0], results[1], name + " " + [dst, src, delta]);
    }
  }
}

const indexed = "corpora/bulk-memory/indexed.ts";
compile("indexed-plain", [], indexed);
const indexedWat = compile("indexed-auto", flags, indexed);
assert.match(indexedWat, /memory\.copy/);
assert.equal(indexedWat.match(/memory\.fill/g)?.length, 2);
execFileSync(
  process.execPath,
  [
    "corpora/bulk-memory/run.mjs",
    out + "/indexed-plain.wasm",
    out + "/indexed-auto.wasm",
    "--verify",
  ],
  { stdio: "inherit" },
);

const offsetFixture = "transform/__tests__/bulk-index-fixture.ts";
compile("offset-plain", [], offsetFixture);
const offsetWat = compile("offset-auto", flags, offsetFixture, true, true, false, true);
assert.equal(offsetWat.match(/memory\.copy/g)?.length, 3);
assert.equal(offsetWat.match(/memory\.fill/g)?.length, 1);
const offsetApis = await Promise.all(
  ["offset-plain", "offset-auto"].map(async (name) => {
    const {
      instance: { exports: api },
    } = await WebAssembly.instantiate(readFileSync(out + "/" + name + ".wasm"));
    api.memory.grow(1);
    return api;
  }),
);
for (const [first, end] of [
  [3, 73],
  [3, 1032],
  [16, 15],
  [-5, 65],
  [-5, -5],
  [0x7fffffff, -0x80000000],
  [0x10000000, 0x10000040],
  [-0x80000000, -0x7fffffc0],
]) {
  for (const [dst, src] of [
    [4096, 128],
    [4099, 4096],
    [4000, 4096],
    [65000, 1024],
  ]) {
    const calls = [
      ["copyRange", [dst, src, first, end]],
      ["copyRemaining", [dst, src, first, end]],
      ["blendRange", [dst, src, src, first, end]],
      ["blendRange", [dst, src, 2048, first, end]],
      ["maskedRange", [dst, src, src, 2048, first, end]],
      ["maskedRange", [dst, src, src, 65500, first, end]],
    ];
    for (const [name, args] of calls) {
      const observations = offsetApis.map((api) => {
        const bytes = new Uint8Array(api.memory.buffer);
        bytes.set(inputs);
        let result;
        try {
          result = api[name](...args);
        } catch (error) {
          if (!(error instanceof WebAssembly.RuntimeError)) throw error;
          result = "trap";
        }
        return [result, Buffer.from(bytes)];
      });
      assert.deepEqual(
        observations[0],
        observations[1],
        [name, first, end, dst, src].join(","),
      );
    }
  }
}
