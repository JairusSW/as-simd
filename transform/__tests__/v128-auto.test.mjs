import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const output = "build/transform-tests";
const fixture = "transform/__tests__/v128-auto-fixture.ts";

function compile(name, simd, target = "portable") {
  const args = [
    fixture,
    "--config",
    "none",
    "-O0",
    "--noAssert",
    "--transform",
    "./transform",
    "--initialMemory",
    "1",
    "-o",
    `${output}/${name}.wasm`,
    "--textFile",
    `${output}/${name}.wat`,
  ];
  if (simd) args.push("--enable", "simd");
  execFileSync("node_modules/.bin/asc", args, {
    stdio: "inherit",
    env: { ...process.env, AS_SIMD_TARGET: target },
  });
}

function compileVectors(name, fixtureName, simd, extra = []) {
  const args = [
    `transform/__tests__/${fixtureName}`,
    "--config",
    "none",
    "-O0",
    "--noAssert",
    "--transform",
    "./transform",
    "--initialMemory",
    "1",
    "-o",
    `${output}/${name}.wasm`,
    "--textFile",
    `${output}/${name}.wat`,
  ];
  if (simd) args.push("--enable", "simd");
  execFileSync("node_modules/.bin/asc", [...args, ...extra], {
    stdio: "inherit",
  });
}

for (const features of [[], ["--enable", "simd"]]) {
  const result = spawnSync("node_modules/.bin/asc", [
    "transform/__tests__/invalid-generic-field.ts", "--config", "none",
    "--transform", "./transform", "--noEmit", ...features,
  ], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /TS2564:.*RecordValue.*#first/);
  assert.match(result.stderr, /TS2540:.*#previous/);
  assert.match(result.stderr, /TS2454: Variable .value. is used before being assigned/);
}

compile("v128-fallback", false);
compile("v128-native", true);
compile("v128-native-x64", true, "x64");

const fallbackWat = readFileSync(`${output}/v128-fallback.wat`, "utf8");
const nativeWat = readFileSync(`${output}/v128-native.wat`, "utf8");
assert.doesNotMatch(fallbackWat, /(?:^\s*|\()(?:v128|i8x16|i32x4)\./m);
assert.match(nativeWat, /i8x16\.|i32x4\./);

const imports = {
  env: {
    abort() {
      throw new Error("fallback aborted");
    },
  },
};
const fallback = (
  await WebAssembly.instantiate(
    readFileSync(`${output}/v128-fallback.wasm`),
    imports,
  )
).instance;
const native = (
  await WebAssembly.instantiate(
    readFileSync(`${output}/v128-native.wasm`),
    imports,
  )
).instance;

for (const profile of ["v128-native", "v128-fallback"]) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(
    readFileSync(`${output}/${profile}.wasm`), imports,
  );
  const dst = api.memory.grow(1) * 65536;
  // Sparse vectors sort as four zero lanes even if memory at 0 is in use.
  new Uint8Array(api.memory.buffer, 0, 16).fill(0x7d);
  for (const len of [0, 1, 2, 3, 17, 48, 49, 97, 257]) {
    const expected = Array.from({ length: len }, (_, i) =>
      i % 3 === 1 ? [0, 0, 0, 0] : [i * 11 % 13 - 6, i + 1, 2, 3],
    ).sort((a, b) => a[0] - b[0] || a[1] - b[1]).flat();
    for (const fixed of [0, 1]) {
      api.sortVectorCollection(dst, len, fixed);
      assert.deepEqual([...new Int32Array(api.memory.buffer, dst, len * 4)], expected, `sort ${len}/${fixed}`);
    }
  }
}

for (let kind = 0; kind < 5; kind++) {
  const values = [native.exports, fallback.exports].map(api => {
    new Uint8Array(api.memory.buffer, 9, 8).set([3,2,1,0,255,254,253,252]);
    const result = api.partialOffset(1,kind);
    const before = new Uint8Array(api.memory.buffer,0,8).slice();
    assert.throws(() => api.partialOffset(0xfffffffc,kind), WebAssembly.RuntimeError);
    assert.deepEqual(new Uint8Array(api.memory.buffer,0,8),before);
    return result;
  });
  assert.equal(values[0],values[1]);
}

for (let a = -128; a < 128; a += 7) {
  for (let b = -128; b < 128; b += 11) {
    assert.equal(
      fallback.exports.autoV128(a, b),
      native.exports.autoV128(a, b),
    );
  }
}

for (let i = 0; i < 1_000; i++) {
  const values = new Uint32Array(native.exports.memory.buffer, 0, 4);
  values.set([i, i * 3, i * 5, i * 7]);
  new Uint32Array(fallback.exports.memory.buffer, 0, 4).set(values);
  assert.equal(
    fallback.exports.autoV128Memory(0, i | 0, (i * 13) | 0),
    native.exports.autoV128Memory(0, i | 0, (i * 13) | 0),
  );
  assert.deepEqual(
    [...new Uint32Array(fallback.exports.memory.buffer, 0, 4)],
    [...new Uint32Array(native.exports.memory.buffer, 0, 4)],
  );
}

console.log("automatic native-v128/SWAR fallback parity tests passed");

compileVectors("vectors-auto-swar", "vectors-auto-fixture.ts", false);
compileVectors("vectors-auto-simd", "vectors-auto-fixture.ts", true);
compileVectors("vectors-import-swar", "vectors-import-fixture.ts", false);
compileVectors("vectors-import-simd", "vectors-import-fixture.ts", true);

const vectorModules = {};
for (const name of [
  "vectors-auto-swar",
  "vectors-auto-simd",
  "vectors-import-swar",
  "vectors-import-simd",
]) {
  vectorModules[name] = (
    await WebAssembly.instantiate(
      readFileSync(`${output}/${name}.wasm`),
      imports,
    )
  ).instance.exports;
}
assert.doesNotMatch(
  readFileSync(`${output}/vectors-auto-swar.wat`, "utf8"),
  /v128\.|i32x4\./,
);
assert.match(
  readFileSync(`${output}/vectors-auto-simd.wat`, "utf8"),
  /i32x4\./,
);
function functionBody(wat, name) {
  const start = wat.indexOf(
    `(func $${name.includes("/") ? name : "transform/__tests__/vectors-auto-fixture/" + name} `,
  );
  assert.notEqual(start, -1, `${name} body not found`);
  const next = wat.indexOf("\n (func $", start + 1);
  return wat.slice(start, next < 0 ? wat.length : next);
}
for (const mode of ["swar", "simd"]) {
  const wat = readFileSync(`${output}/vectors-auto-${mode}.wat`, "utf8");
  const splat = "assembly/v128/value/V128Fallback.splat<i32>";
  const countNew = (body) =>
    (body.match(/call \$~lib\/rt\/itcms\/__new/g) ?? []).length;
  const allocations = (name) => {
    const body = functionBody(wat, name);
    const calls = body.split("call $" + splat).length - 1;
    return (
      countNew(body) + (calls ? calls * countNew(functionBody(wat, splat)) : 0)
    );
  };
  assert.equal(
    allocations("v256Checksum"),
    5,
    `dedicated v256 ${mode} value chain regressed`,
  );
  assert.equal(
    allocations("v512Checksum"),
    5,
    `dedicated v512 ${mode} value chain regressed`,
  );
  assert.equal(allocations("legacyV256Checksum"), 12);
  assert.equal(allocations("legacyV512Checksum"), 16);
}
for (let a = -100; a <= 100; a += 9) {
  for (let b = -100; b <= 100; b += 13) {
    const expected = vectorModules["vectors-auto-swar"].vectorChecksum(a, b);
    for (const exports of Object.values(vectorModules)) {
      assert.equal(exports.vectorChecksum(a, b), expected);
      assert.equal(exports.laneNamespaceChecksum(a, b), 2n * BigInt(a));
      if (exports.v256Checksum) assert.equal(exports.v256Checksum(a, b), a);
      if (exports.v512Checksum) assert.equal(exports.v512Checksum(a, b), a);
    }
  }
}
console.log(
  "explicit and auto-injected generic/lane vector namespace parity tests passed",
);

for (const name of ["v128-native", "v128-native-x64", "v128-fallback"]) {
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(
    readFileSync(output + "/" + name + ".wasm"),
    imports,
  );
  const address = api.memory.grow(1) * 65536;
  const bytes = new Uint8Array(api.memory.buffer);
  const record = new BigUint64Array(api.memory.buffer, address, 2);
  for (const [i, first, second] of [
    [-3, 10n, 20n],
    [-2, 0n, 0n],
    [-1, 30n, 40n],
    [2, 30n, 40n],
  ]) {
    api.readRelative(address, i);
    assert.deepEqual([...record], [first, second]);
  }
  for (const i of [-4, 3, -2147483648]) {
    record.fill(77n);
    assert.throws(() => api.readRelative(address, i));
    assert.deepEqual([...record], [77n, 77n]);
  }
  assert.equal(api.packedBytes(0), 3);
  assert.equal(api.packedBytes(1), 0x12345678 ^ 3);
  assert.equal(api.packedBytes(2), 0x123456ff ^ 3);
  assert.throws(() => api.packedBytes(-1));
  assert.throws(() => api.packedBytes(3));
  assert.equal(api.escapedBuffer(), 19);
  for (const i of [0, 1, 2]) assert.equal(api.acrossCalls(i), 0x12345678);
  assert.throws(() => api.acrossCalls(3));
  assert.equal(api.acrossSecondCaller(), 0x12345678);
  assert.equal(api.mixedCallers(), 47);
  for (const i of [0, 1, 2]) assert.equal(api.returnedBuffer(i), 0x12345678);
  assert.throws(() => api.returnedBuffer(3));
  for (const i of [-1, 0, 1, 2]) assert.equal(api.conditionalBuffer(i), BigInt(43 + Math.max(0, i)));
  assert.equal(api.reassignedBuffer(false), 17n);
  assert.equal(api.reassignedBuffer(true), 29n);
  assert.equal(api.conditionalEscape(false), 51);
  assert.equal(api.conditionalEscape(true), 73);
  assert.equal(api.escapingAssignment(), 33n);
  assert.equal(api.directBuffer(), 0x12345678);
  assert.equal(api.readMixedFactory(), 73);
  assert.equal(api.publicBufferReader(api.escapingFactory()), 73);
  const ptr = 4096;
  for (let i = 0; i < 32; i++) bytes[ptr + i] = i + 1;
  assert.throws(() => api.transferFault(-1, -1), WebAssembly.RuntimeError);
  assert.equal(api.transferFault(0, ptr), 0x04030201);
  const expected = bytes.slice(ptr, ptr + 32);
  expected.copyWithin(16, 11, 27);
  expected.copyWithin(3, 16, 32);
  api.overlappingTransfer(ptr);
  assert.deepEqual(bytes.slice(ptr, ptr + 32), expected);
  for (let i = 0; i < 32; i++) bytes[ptr + i] = i + 1;
  for (const [move, width, layout] of [
    ["moveGenericVector", 16, 20],
    ["moveGenericDouble", 8, 11],
    ["moveGenericByte", 1, 1],
  ]) {
    const expected = bytes.slice(ptr, ptr + 32);
    expected.copyWithin(5, 1, 1 + width);
    const expectedHigh = new DataView(bytes.buffer).getBigUint64(ptr + 9, true);
    assert.equal(api[move](ptr + 3, ptr), layout);
    if (move === "moveGenericVector" && name === "v128-fallback")
      assert.equal(api.lastHighWord(), expectedHigh);
    assert.deepEqual(bytes.slice(ptr, ptr + 32), expected, move);
    for (let i = 0; i < 32; i++) bytes[ptr + i] = i + 1;
  }
  const beforeFault = bytes.slice(ptr, ptr + 32);
  assert.throws(
    () => api.moveGenericVector(ptr, bytes.length - 9),
    WebAssembly.RuntimeError,
  );
  assert.deepEqual(bytes.slice(ptr, ptr + 32), beforeFault);
  assert.equal(api.copyVectorAlias(ptr + 96, ptr), 21);
  assert.deepEqual(
    bytes.slice(ptr + 98, ptr + 114),
    bytes.slice(ptr + 1, ptr + 17),
  );
  api.genericMemory(ptr + 32, ptr);
  assert.deepEqual(
    bytes.slice(ptr + 34, ptr + 50),
    bytes.slice(ptr + 1, ptr + 17),
  );
  assert.equal(api.secondVector(ptr + 64, ptr), 4);
  assert.deepEqual(
    bytes.slice(ptr + 64, ptr + 80),
    bytes.slice(ptr + 16, ptr + 32),
  );
  bytes.fill(0x55, bytes.length - 8);
  assert.throws(
    () => api.genericMemory(bytes.length - 10, ptr),
    WebAssembly.RuntimeError,
  );
  assert.ok(bytes.slice(-8).every((x) => x === 0x55));
}

const booleanBody = functionBody(
  fallbackWat,
  "transform/__tests__/v128-auto-fixture/booleanTree",
);
assert.match(booleanBody, /i64\.xor/);
assert.doesNotMatch(booleanBody, /call .*?(?:V128Fallback|__new)/);
for (const name of ["v128-native", "v128-fallback"]) {
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(
    readFileSync(output + "/" + name + ".wasm"),
    imports,
  );
  const base = api.memory.grow(1) * 65536;
  const bytes = new Uint8Array(api.memory.buffer);
  for (const dst of [base + 1, base + 19, base + 64]) {
    for (let i = 0; i < 96; i++) bytes[base + i] = i * 31;
    const expected = Array.from({ length: 16 }, (_, i) => {
      const a = bytes[base + i],
        b = bytes[base + 16 + i],
        mask = a ^ bytes[dst + i];
      return ((a & ~b & mask) | (~(a | b) & ~mask)) & 255;
    });
    api.booleanTree(dst, base, base + 16);
    assert.deepEqual(Array.from(bytes.slice(dst, dst + 16)), expected);
  }
  const expectedSum = bytes
    .slice(base + 1, base + 17)
    .map((x) => Math.min(255, x + 24));
  api.genericTree(base + 2, base);
  assert.deepEqual(bytes.slice(base + 2, base + 18), expectedSum);
  bytes.fill(0x5a, bytes.length - 8);
  assert.throws(
    () => api.booleanTree(bytes.length - 8, base, base),
    WebAssembly.RuntimeError,
  );
  assert.throws(
    () => api.booleanTree(0xfffffffc, base, base),
    WebAssembly.RuntimeError,
  );
  assert.throws(
    () => api.booleanTree(base, 0xfffffffc, base),
    WebAssembly.RuntimeError,
  );
  assert.ok(bytes.slice(-8).every((x) => x === 0x5a));
}

assert.doesNotMatch(
  functionBody(
    fallbackWat,
    "transform/__tests__/v128-auto-fixture/genericTree",
  ),
  /call .*?(?:V128Fallback|__new)/,
);

for (const n of [0, 1, 2, 5, 8])
  for (const [target, start, end] of [
    [0, 0, 3],
    [1, 0, 4],
    [-4, -3, -1],
    [2, 2, 2],
    [0, 3, 1],
    [20, -40, 60],
  ])
    for (const i of [-n - 1, -n, -1, 0, n - 1, n]) {
      function call(api) {
        try {
          return api.exports.mutateRecords(n, target, start, end, i);
        } catch (error) {
          return error.constructor.name;
        }
      }
      assert.equal(
        call(fallback),
        call(native),
        JSON.stringify([n, target, start, end, i]),
      );
    }

for (const [start, end] of [[0, 4], [1, 3], [-3, -1], [4, 1], [-2147483648, 2147483647]]) {
  const elements = new Array(4).fill([3n, 5n]);
  elements.fill([13n, 21n], start, end).copyWithin(1, 3).reverse();
  elements[1] = [37n, 41n];
  const expected = elements.flat().reduce((h, lane) => BigInt.asIntN(64, h * 31n + lane), 0n);
  assert.equal(fallback.exports.chainedRecords(start, end), expected);
  // The pinned native FILL implementation mixes usize length with signed start.
  // A start below -length can wrap before the allocation.
  if (start >= -elements.length) assert.equal(native.exports.chainedRecords(start, end), expected);
}
for (const api of [native, fallback]) assert.equal(api.exports.escapeChain(), 41n);

for (let kind = 0; kind < 5; kind++) {
  const expected = [9, 0, 54, 36, 54][kind];
  assert.equal(native.exports.typeTraits(kind), expected);
  assert.equal(fallback.exports.typeTraits(kind), expected);
}
for (const { exports } of [native, fallback]) {
  assert.equal(exports.evaluatedTraits(), 31);
  assert.equal(exports.shadowedTrait(), 1);
}

for (const mode of ["swar", "native"]) {
  const name = "linked-arrays-" + mode;
  compileVectors(name, "linked-arrays/entry.ts", mode === "native");
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(
    readFileSync(output + "/" + name + ".wasm"),
    imports,
  );
  assert.equal(api.linkedHigh(0), 1000);
  assert.equal(api.linkedHigh(1), 99);
  assert.equal(api.linkedHigh(2), 1002);
  assert.equal(api.freshArgument(), 0);
  const at = api.memory.grow(1) * 65536;
  api.directRead(at);
  assert.deepEqual(
    [...new BigUint64Array(api.memory.buffer, at, 2)],
    [11n, 1001n],
  );
  assert.equal(api.publicRead(api.escaped()), 65535);
}

for (const { exports: api } of [native, fallback]) {
  const at = api.memory.grow(1) * 65536;
  const bytes = new Uint8Array(api.memory.buffer);
  bytes.fill(0x80, at, at + 19);
  assert.equal(api.countSignsAt(at + 1), 552);
  assert.equal(api.shadowedCount(at + 1), 65535 + 17);
  bytes[at + 18] = 0;
  assert.equal(api.countSignsAt(at + 1), 535);
  for (const p of [bytes.length - 17, 0xffffffff])
    assert.throws(() => api.countSignsAt(p), WebAssembly.RuntimeError);
}

for (const simd of [false,true]) {
  const name = "directory-buffer-" + (simd ? "native" : "swar");
  compileVectors(name, "linked-arrays/directory.ts", simd);
  const {instance:{exports:api}}=await WebAssembly.instantiate(readFileSync(output+"/"+name+".wasm"),imports);
  const barrel = "barrel-buffer-" + (simd ? "native" : "swar");
  compileVectors(barrel, "linked-arrays/import-barrel.ts", simd);
  const {instance:{exports:barrelApi}}=await WebAssembly.instantiate(readFileSync(output+"/"+barrel+".wasm"),imports);
  const aliases = "local-array-alias-" + (simd ? "native" : "swar");
  compileVectors(aliases, "linked-arrays/aliases.ts", simd);
  const { instance: { exports: local } } = await WebAssembly.instantiate(readFileSync(output + "/" + aliases + ".wasm"), imports);
  assert.equal(local.scalar(-12345), -12345);
  const namespaces = "namespace-buffer-" + (simd ? "native" : "swar");
  compileVectors(namespaces, "linked-arrays/namespace.ts", simd);
  const { instance: { exports: ns } } = await WebAssembly.instantiate(readFileSync(output + "/" + namespaces + ".wasm"), imports);
  compileVectors(namespaces + "-escape", "linked-arrays/namespace-escape.ts", simd);
  const { instance: { exports: escaped } } = await WebAssembly.instantiate(readFileSync(output + "/" + namespaces + "-escape.wasm"), imports);
  assert.equal(escaped.originalType(), 1);
  for(const [lo,hi] of [[17n,139n],[-11n,23n],[0x100000001n,-57n]]) {
    assert.equal(barrelApi.raw(lo,hi),lo+hi);
    assert.equal(ns.raw(lo, hi), lo + hi);
    assert.equal(local.raw(lo, hi), lo + hi);
    const addr = local.make(lo, hi);
    assert.deepEqual([...new BigInt64Array(local.memory.buffer, addr, 4)], [lo, hi, hi, lo]);
    assert.equal(api.readDirectory(lo,hi),lo+hi);
    assert.equal(api.readBoth(lo,hi),lo+hi+7n);
  }
}

compileVectors("linked-alias", "linked-arrays/compiler-alias.ts", false, [
  "--use",
  "aliasedStore=transform/__tests__/linked-arrays/provider/storeRecord",
]);
const aliased = await WebAssembly.instantiate(
  readFileSync(output + "/linked-alias.wasm"),
  imports,
);
assert.equal(aliased.instance.exports.throughAlias(), 99n);

for (const { exports: api } of [native, fallback]) {
  assert.equal(api.defaultVectorLane(37n), 0n);
  assert.equal(api.defaultVectorLane(-11n), 37n);
  assert.equal(api.defaultVectorLane(0n), -11n);
}

for (const { exports: api } of [native, fallback]) {
  assert.equal(api.collectionLane(0, 0), 0n);
  assert.equal(api.collectionLane(1, -1), 0n);
  assert.equal(api.collectionLane(2, 1), 0n);
  assert.equal(api.collectionLane(3, 4), 0n);
  assert.equal(api.collectionLane(3, 5), 73n);
  assert.equal(api.collectionLane(4, 0), 73n);
  assert.throws(() => api.collectionLane(0, 2));
  assert.throws(() => api.readEmptyReference());
}

for (const { exports: api } of [native, fallback])
  assert.equal(api.arrayScalars(-9.5, 270), 4.5);

for (const { exports: api } of [native, fallback]) {
  assert.equal(api.exchangeImportedDefaults(13n), 0n);
  assert.equal(api.exchangeImportedDefaults(29n), 26n);
  assert.equal(api.exchangeImportedDefaults(5n), 71n);
  assert.equal(api.genericFieldDefault(91n), 91n);
  assert.equal(api.genericFieldDefault(-27n), -27n);
  assert.equal(api.ordinaryGenericFields(), 8);
}
