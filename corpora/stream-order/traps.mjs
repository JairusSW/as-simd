import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const variants = [];
const files = process.argv.slice(2);
const primeHeap = files[0] === "--prime-heap";
if (primeHeap) files.shift();
const longPipeline = files[0] === "--long-pipeline";
if (longPipeline) files.shift();
const shiftedBinary = files[0] === "--shifted-binary";
if (shiftedBinary) files.shift();
const parityStream = files[0] === "--parity-stream";
if (parityStream) files.shift();
const largeGroups = files[0] === "--large-groups";
if (largeGroups) files.shift();
const largeCursor = files[0] === "--large-cursor";
if (largeCursor) files.shift();
const sparseInputs = files[0] === "--sparse-inputs";
if (sparseInputs) files.shift();
const neutralCopy = files[0] === "--neutral-copy";
if (neutralCopy) files.shift();
const equalInputs = files[0] === "--equal-inputs";
if (equalInputs) files.shift();
const uniformOutput = files[0] === "--uniform-output";
if (uniformOutput) files.shift();
const onlyKernels = files[0]?.startsWith("--kernels=") ? files.shift().slice(10).split(",") : undefined;
if (!files.length)
  files.push(
    "build/corpora/stream-order.wasm",
    "build/corpora/index-native.wasm",
  );
assert.ok(files.length >= 2);
const windowSize = longPipeline ? 4194304 : largeCursor ? 1048576 : largeGroups || shiftedBinary || parityStream ? 262144 : 16384;
for (const path of files) {
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(path), {
    env: {
      abort() {
        throw Error("AssemblyScript abort");
      },
    },
  });
  // Initialize the managed allocator before growing the separate boundary test window.
  if (primeHeap) api.__pin(api.__new(16, 1));
  api.memory.grow(Math.ceil(windowSize / 65536));
  variants.push(api);
}
for (const api of variants) {
  for (const name of onlyKernels ?? []) {
    assert.equal(typeof api[name], "function", name);
    assert.equal(api[name].length, 4, name);
  }
}
for (const name of Object.keys(variants[0]).filter(
  (n) =>
    typeof variants[0][n] === "function" &&
    variants[0][n].length === 4 &&
    !n.startsWith("__") &&
    (!onlyKernels || onlyKernels.includes(n)),
)) {
  const pairs = ["pcmMix", "pcmResidual", "lumaBlend", "bitmapDifference"];
  if ((largeCursor || shiftedBinary) && !pairs.includes(name) || longPipeline && ![...pairs, "raidParity"].includes(name)) continue;
  if (parityStream && name !== "raidParity") continue;
  const cases = shiftedBinary || parityStream ? [1, 2, 7, 8, 15].flatMap(phase => {
    const count = 4097;
    const src = 70016 + phase, other = 140032 + phase;
    const end = windowSize - 16 * count;
    return [
      ...[4095, 4096, count, 4098, 4099, 4100, 4104, 4105].map(blocks => [[phase, src, other], blocks]),
      ...[0, 15].map(dst => [[dst, src, other], count]),
      [[phase, src, other + 1], count],
      [[phase, src + 1, other + 3], count],
      [[phase, src + 1, end - 1], count],
      [[phase, src + 1, end + 1], count],
      [[src, src, other], count],
      [[other, src, other], count],
      [[src, src, src], count],
      [[src + 16, src, other], count],
      [[src - 16, src, other], count],
      [[phase, src, src + 16], count],
      [[phase, end - 16 + phase, src], count],
      [[phase, src, end + phase], count],
      [[end + phase, src, other], count],
    ];
  }) : longPipeline ? [
    ...[32767, 32768, 32769, 32771, 32775, 32776].map(count => [[1, 524321, 1048643], count]),
    [[1, 17, 1048643], 32769],
    [[17, 1, 1048643], 32769],
    [[1, 1, 1048643], 32769],
    [[1, 1048643, 1], 32769],
    [[1, 524321, 524321], 32769],
    ...[0, 1, 2].flatMap(index => [-1, 0, 1].map(skew => {
      const args = [1, 524321, 1048643];
      args[index] = windowSize - 16 * 32769 + skew;
      return [args, 32769];
    })),
    [[1, 524321, windowSize - 65], 0xffffffff],
  ] : largeCursor ? [
    ...[16383, 16384, 16385].map(count => [[1, 262177, 524355], count]),
    [[1, 262177, 524000], 32769],
    [[1, 17, 524355], 16385],
    [[17, 1, 524355], 16385],
    [[524355, 1, 524355], 16385],
    [[1, 524355, 524355], 16385],
    ...[0, 1, 2].flatMap(index => [16385, 0x10000000, 0xffffffff].map(count => {
      const offsets = [1, 262177, 524355];
      offsets[index] = count === 16385 ? windowSize - count * 16 + 1 : windowSize - 65;
      return [offsets, count];
    })),
  ] : [
    [[0, 1537, 3075], 37],
    [[100, 101, 103], 37],
    [[103, 101, 100], 37],
    [[101, 101, 101], 37],
    [[windowSize - 16 * 37, 1, 777], 37],
    ...[255, 256, 257].map(count => [[1, 5003, 10005], count]),
    [[103, 101, 100], 257],
    [[1, 65, 10005], 257],
    [[1, 1, 97], 257],
    [[97, 1, 97], 257],
    [[65, 1, 10005], 257],
    ...[0, 1, 2].flatMap((index) =>
      [7, 37, 257, 0xffffffff].map((count) => {
        const args = [0, 1537, 3075];
        args[index] = windowSize - 40;
        return [args, count];
      }),
    ),
  ];
  if (longPipeline) cases.push(
    ...[65535, 65536, 65537].map(count => [[1, 1048609, 2097219], count]),
    [[1, 17, 2097219], 65537],
    [[17, 1, 2097219], 65537],
    [[1, 1048609, windowSize - 16 * 65537], 65537],
    [[1, 1048609, windowSize - 16 * 65537 + 1], 65537],
    ...[2, 8].flatMap(phase => [
      ...[65535, 65536, 65537].map(count => [[phase, 1048608 + phase, 2097216 + phase], count]),
      [[phase, 1048608 + phase, windowSize - 16 * 65536 + phase], 65536],
    ]),
  );
  if (equalInputs) {
    cases.push(
      ...[0, 1, 63, 64, 65, 257].flatMap(count =>
        [[0, 70001, 70001], [70001, 70001, 70001], [70009, 70001, 70001],
          [70001, 70009, 70009], [70017, 70001, 70001]].map(offsets => [offsets, count])),
      [[1, windowSize - 40, windowSize - 40], 64],
      [[windowSize - 40, 1, 1], 64],
      [[1, windowSize - 1025, windowSize - 1025], 64],
      [[windowSize - 1024, 1, 1], 64],
      [[25, windowSize - 48, windowSize - 48], 0x10000000],
    );
  }
  if (uniformOutput) {
    cases.push(
      ...[4095, 4096, 4097, 4103].flatMap(count =>
        ["uniform-white", "uniform-zero", "uniform-then-dense"].map(data => [[1, 70001, 150001], count, data])),
      [[70009, 70001, 150001], 4097, "uniform-white"],
      [[69993, 70001, 150001], 4097, "uniform-zero"],
      [[70001, 70001, 150001], 4097, "uniform-then-dense"],
      [[1, windowSize - 65536, 150001], 4097, "uniform-white"],
      [[windowSize - 65536, 70001, 150001], 4097, "uniform-zero"],
    );
  }
  if (neutralCopy) {
    const count = 4097;
    const delta = 140005;
    const data = ["copy-zero", "copy-short", "copy-islands", "copy-dense-tail", "copy-dense-head"];
    cases.push(
      ...[4095, 4096, count, 4104].flatMap(blocks => data.map(kind => [[1, 70003, delta], blocks, kind])),
      ...[70003, 69995, 70011, delta, delta - 1, delta + 1].map(dst => [[dst, 70003, delta], count, "copy-zero"]),
      [[70003, 70003, delta], count, "copy-dense-head"],
      ...[0, 1, 2].flatMap(index => [-1, 0, 1].map(skew => {
        const offsets = [1, 70003, delta];
        offsets[index] = windowSize - count * 16 + skew;
        return [offsets, count, "copy-islands"];
      })),
    );
  }
  if (largeGroups) {
    cases.push(
      ...[1, 2, 4, 7, 8, 15].map(phase => [[phase, 70016 + phase, 140032 + phase], 257]),
      ...[0, 2, 4, 8].flatMap(phase => [[phase + 4, 70016 + phase, 140032 + phase],
        [phase, 70020 + phase, 140036 + phase], [phase, 70020 + phase, 140032 + phase]]
        .map(offsets => [offsets, 257])),
      ...[4095, 4096, 4097].map(count => [[1, 70017, 140033], count]),
      ...[[4, 70016, 140032], [0, 70020, 140036], [8, 70020, 140036], [0, 70024, 140040]]
        .map(offsets => [offsets, 4096]),
      ...[1, 2, 4, 8, 15].flatMap(phase => [[phase, phase, 140032 + phase],
        [phase, 70016 + phase, phase], [phase, phase, phase]].map(offsets => [offsets, 4097])),
      ...[1, 2, 4, 8, 15].flatMap(phase => [4096, 4098, 4103, 4104].map(count =>
        [[phase, 70016 + phase, 140032 + phase], count])),
      [[70017, 70001, 140001], 257],
      [[1, 70017, windowSize - 16 * 257 + 1], 257],
      ...[127, 128, 129, 1023, 1024, 1025, 2047, 2048, 2049, 4095, 4096, 4097].map(count => [[1, 70003, 140005], count]),
      ...[0, 16, 32, 48].map(offset => [[offset, 70016, 140032], 1027]),
      [[1, 65, 70003], 1025],
      [[65, 1, 70003], 1025],
      [[103, 101, 100], 4097],
      [[100, 101, 103], 4097],
      [[103, 103, 103], 4097],
      [[1, 65553, 140005], 4097],
      [[65553, 1, 140005], 4097],
      [[windowSize - 16 * 4097, 1, 70003], 4097],
      ...[0, 1, 2].flatMap(index =>
        [4097, 0x0fffffff, 0x10000000, 0x10000001].map(count => {
          const args = [1, 70003, 140005];
          args[index] = count === 4097 ? windowSize - 16 * count + 1 : windowSize - 65;
          return [args, count];
        })),
    );
    if (name === "lumaStatistics") {
      cases.push(...[123, 124, 125, 127, 128, 129, 248, 249].flatMap(count =>
        [0, 255].map(value => [[1, 70003, 140005], count, value])));
    }
    if (name === "signedByteSum" || name === "unsignedByteSum") {
      const value = name === "signedByteSum" ? 0x80 : 0xff;
      cases.push(...[128, 129, 256, 257].map(count => [[1, 70003, 140005], count, value]));
    }
    if (["clipFloatUpper", "gateFloatUpper", "quantizeEnvelope32"].includes(name)) {
      cases.push([[4, 70020, 140036], 4097, "float-edges"], [[4, 4, 140036], 4097, "float-edges"]);
    }
    if (name.startsWith("parityUpdate") || name === "observe") {
      cases.push(
        [[1, 70017, 70017], 4097],
        [[70017, 1, 1], 4097],
        [[97, 97, 81], 4097],
        [[81, 97, 81], 4097],
        [[97, 81, 97], 4097],
        [[81, 81, 97], 4097],
        [[windowSize - 40, windowSize - 40, 70017], 4097],
        [[70017, windowSize - 40, windowSize - 40], 4097],
      );
    }
  }
  if (sparseInputs) {
    const length = 16 * 257;
    cases.push([[7000, 120, 25000], 257, true]);
    cases.push([[120, 120, 25000], 257, true], [[25000, 120, 25000], 257, true]);
    cases.push([[7000, 120, 25000], 257, "probes"]);
    if (largeGroups) cases.push([[1, 70003, 140005], 1027, "dense-tail"]);
    if (largeGroups && ["bitmapDifference", "setBitmapBits", "toggleBitmapBits"].includes(name)) {
      for (const layout of [true, "probes", "dense-tail"]) {
        cases.push([[1, 1, 140005], 4097, layout], [[140005, 1, 140005], 4097, layout]);
        cases.push([[1, 1, windowSize - 16 * 4097 + 1], 4097, layout]);
      }
    }
    if (largeGroups && name === "intersectBitmap") {
      for (const [dst, left, right] of [[1, 1, 140005], [140005, 1, 140005],
        [1, 1, 17], [17, 17, 1], [1, 1, windowSize - 16 * 4097 + 1]]) {
        for (const layout of ["identity-mask", "identity-mask-tail", "identity-mask-probes"])
          cases.push([[dst, left, right], 4097, layout]);
      }
    }
    if (largeGroups && ["lumaBlend", "blendStable16"].includes(name)) {
      for (const offsets of [[1, 1, 140005], [140005, 1, 140005], [1, 1, 17], [17, 17, 1],
        [1, 1, windowSize - 16 * 4097 + 1]]) {
        for (const layout of ["blend-equal", "blend-rounded", "blend-dense-tail"])
          cases.push([offsets, 4097, layout]);
      }
    }
    if (largeGroups && ["pcmMagnitude", "lumaBrightness", "thresholdImage"].includes(name)) {
      cases.push([[1, 1, 140005], 4097, "fixed-point-tail"]);
      const end = windowSize - 4097 * 16;
      cases.push([[end, end, 1], 4097, "fixed-point-tail"], [[end + 1, end + 1, 1], 4097, "fixed-point-tail"]);
      cases.push([[3, 3, 1], 16383, "fixed-point-tail"], [[0, 0, 1], 16384, "fixed-point-tail"]);
      cases.push([[1, 1, 1], 16384, "fixed-point-tail"], [[0, 0, 1], 16385, "fixed-point-tail"]);
    }
    for (const index of [0, 1, 2]) {
      const offsets = [7000, 120, 25000];
      offsets[index] = windowSize - length + 1;
      cases.push([offsets, 257, true]);
    }
    if (largeGroups && name.startsWith("parityUpdate")) {
      cases.push(
        [[1, 70003, 140005], 4099, "equal-parity"],
        [[1, 70003, 140005], 4099, "dense-parity-tail"],
        [[65, 1, 140005], 4099, "equal-parity"],
      );
    }
  }
  for (const [offsets, count, sparse] of cases) {
    const result = variants.map((api) => {
      const size = api.memory.buffer.byteLength;
      const start = size - windowSize;
      const region = new Uint8Array(api.memory.buffer, start, windowSize);
      for (let i = 0; i < region.length; i++) region[i] = (i * 11 + 19) & 255;
      if (typeof sparse === "number") {
        for (const src of offsets.slice(1)) region.fill(sparse, src, src + count * 16);
      } else if (sparse === "float-edges") {
        const input = new DataView(region.buffer, region.byteOffset + offsets[1], count * 16);
        const values = [0xff800000, 0x80000000, 0, 0x3f400000, 0x3f400001, 0x7f800000, 0x7f800001, 0xffc00001];
        for (let i = 0; i < count * 4; i++) input.setUint32(i * 4, values[i % values.length], true);
      } else if (sparse === "equal-parity" || sparse === "dense-parity-tail") {
        const equalBlocks = sparse === "equal-parity" ? count : (count >>> 2) * 3;
        region.copyWithin(offsets[2], offsets[1], offsets[1] + equalBlocks * 16);
      } else if (sparse === "probes") {
        for (const offset of offsets.slice(1)) {
          for (const quarter of [0, 1, 2, 3]) {
            const sample = offset + quarter * (count >>> 2) * 16;
            region.fill(0, sample, sample + 16);
          }
        }
      } else if (sparse === "dense-tail") {
        for (const offset of offsets.slice(1))
          region.fill(0, offset, offset + (count >>> 2) * 48);
      } else if (typeof sparse === "string" && sparse.startsWith("copy-")) {
        const delta = offsets[2];
        const blocks = sparse === "copy-short" ? 63 : sparse === "copy-dense-tail" ? count >>> 1 : count;
        const first = sparse === "copy-dense-head" ? count >>> 2 : 0;
        region.fill(0, delta + 16 * first, delta + 16 * blocks);
        if (sparse === "copy-islands") {
          // Exercise a mixed group's GP half, then a SIMD half and the tail.
          for (const byte of [64 * 16 + 63, 128 * 16 + 127, 256 * 16 + 1, count * 16 - 1]) {
            if (delta + byte < windowSize) region[delta + byte] = 0x80;
          }
        }
      } else if (typeof sparse === "string" && sparse.startsWith("uniform-")) {
        const src = offsets[1];
        if (sparse === "uniform-then-dense") {
          const end = Math.min(windowSize, src + 16 * (Math.floor(count / 4) + 3));
          for (let i = src; i < end; i++)
            region[i] = name === "pcmMagnitude" ? 0 : 231 + (i - src) % 25;
        } else region.fill(sparse === "uniform-zero" ? 0 : 255, src, src + count * 16);
      } else if (sparse === "fixed-point-tail") {
        region.fill(name === "lumaBrightness" ? 255 : 0, offsets[1], offsets[1] + (count >>> 3) * 112);
      } else if (typeof sparse === "string" && sparse.startsWith("blend-")) {
        const [dst, left, right] = offsets;
        const other = dst === left ? right : left;
        const neutralBytes = sparse === "blend-dense-tail" ? (count >>> 3) * 112 : count * 16;
        const width = name === "blendStable16" ? 2 : 1;
        const view = new DataView(region.buffer, region.byteOffset, region.byteLength);
        for (let byte = 0; byte < neutralBytes && other + byte + width <= windowSize; byte += width) {
          const value = width === 1 ? view.getUint8(dst + byte) : view.getUint16(dst + byte, true);
          const next = sparse === "blend-rounded" ? Math.max(0, value - 1) : value;
          if (width === 1) view.setUint8(other + byte, next);
          else view.setUint16(other + byte, next, true);
        }
      } else if (typeof sparse === "string" && sparse.startsWith("identity-mask")) {
        const mask = offsets[0] === offsets[1] ? offsets[2] : offsets[1];
        if (sparse === "identity-mask-probes") {
          for (const quarter of [0, 1, 2, 3]) {
            const sample = mask + quarter * (count >>> 2) * 16;
            region.fill(255, sample, sample + 16);
          }
        } else {
          const neutral = sparse === "identity-mask-tail" ? (count >>> 3) * 112 : count * 16;
          region.fill(255, mask, mask + neutral);
        }
      } else if (sparse) {
        for (const offset of offsets.slice(1)) {
          // Keep the first group active, then force the skip check to
          // contend with an otherwise neutral out-of-bounds access.
          region.fill(0, offset, Math.min(offset + 16 * count, windowSize));
        }
        region[offsets[1]] = 0x81;
      }
      const addresses = offsets.map((offset) => start + offset);
      let trapped = false;
      let returned;
      try {
        returned = api[name](...addresses, count);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        trapped = true;
      }
      return { trapped, returned, bytes: region.slice() };
    });
    for (const actual of result.slice(1))
      assert.deepEqual(
        actual,
        result[0],
        name + " count " + count + " addresses " + offsets,
      );
  }
}
console.log(
  "Early loads preserve traps and all preceding writes at span boundaries.",
);
