import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const ownedMemory = process.argv[2] === "--owned-memory";
const maskedFingerprint = process.env.AS_SIMD_FINGERPRINT_MASKED === "1";
const runtimeFingerprint = process.env.AS_SIMD_MAP_RUNTIME_FIXTURE === "1";
const modules = await Promise.all(process.argv.slice(ownedMemory ? 3 : 2).map(async (path) => ({
  path,
  ...await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  }),
})));
const [plain, ...candidates] = modules;
assert.ok(plain && candidates.length);
for (const entry of modules) {
  const api = entry.instance.exports;
  entry.base = ownedMemory ? api.__pin(api.__new(131072, 1)) : api.memory.grow(2) * 65536;
}
const base = plain.base;
const limit = base + 131072;
const seed = new Uint8Array(131072);
let rng = 0xf3adc9d1;
for (let i = 0; i < seed.length; i++) {
  rng = Math.imul(rng, 1664525) + 1013904223 | 0;
  seed[i] = rng >>> 24;
}
function run(entry, name, args) {
  const { instance } = entry;
  const bytes = () => new Uint8Array(instance.exports.memory.buffer, entry.base, seed.length);
  bytes().set(seed);
  const calls = ownedMemory ? args.map((arg, i) => {
    const scalar = i + 1 === args.length || (runtimeFingerprint && name === "previewFingerprint" && i === 3);
    return scalar ? arg : arg - base + entry.base;
  }) : args;
  try {
    const value = instance.exports[name](...calls);
    return [false, bytes(), value];
  } catch (error) {
    assert.ok(error instanceof WebAssembly.RuntimeError);
    return [true, bytes()];
  }
}

function checkSignal(bytes, left, right, a, b, count, c) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sample = offset => (view.getUint32(offset - base, true) & 0x7fffff) / 0x800000 - 0.5;
  const round = Math.fround;
  for (let offset = 0; offset < count * 16; offset += 4) {
    const mix = c === undefined
      ? round(round(sample(a + offset) * 0.75) + round(sample(b + offset) * 0.25))
      : round(round(round(sample(a + offset) + sample(c + offset)) * 0.25) + round(sample(b + offset) * 0.5));
    const output = round(mix * round(1.25 - round(mix * mix)));
    assert.equal(view.getFloat32(left + offset - base, true), output);
  }
  for (let offset = 0; offset < count * 16; offset += 8) {
    let hash = view.getBigUint64(a + offset - base, true);
    const center = view.getBigUint64(b + offset - base, true);
    if (c !== undefined && maskedFingerprint) {
      const mask = view.getBigUint64(c + offset - base, true);
      hash = center ^ ((hash ^ center) & mask);
    } else {
      if (c !== undefined) hash = BigInt.asUintN(64, view.getBigUint64(c + offset - base, true) - hash);
      hash ^= center;
    }
    hash = BigInt.asUintN(64, (hash ^ (hash >> 33n)) * 0xff51afd7ed558ccdn);
    hash = BigInt.asUintN(64, (hash ^ (hash >> 33n)) * 0xc4ceb9fe1a85ec53n);
    assert.equal(view.getBigUint64(right + offset - base, true), hash ^ (hash >> 33n));
  }
}

function checkRuntimeFingerprint(name, bytes, dst, hashes, a, b, count) {
  const input = new DataView(seed.buffer);
  const output = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const audio = name === "mixFingerprint";
  const mask = (1n << 64n) - 1n;
  const rotate = (value, distance) => {
    const shift = BigInt(distance & 63);
    return ((value << shift) | (value >> (64n - shift))) & mask;
  };
  const tuning = audio ? count : b;
  const clamp16 = value => Math.max(-32768, Math.min(32767, value));
  for (let offset = 0; offset < count * 16; offset += audio ? 2 : 4) {
    const read = a + offset - base;
    const write = dst + offset - base;
    if (audio) {
      const sum = clamp16(input.getInt16(read, true) + input.getInt16(b + offset - base, true));
      assert.equal(output.getInt16(write, true), clamp16(sum + (count & 31) - 16));
    } else {
      const sample = (input.getUint32(read, true) & 0x7fffff) / 0x800000 - 0.5;
      assert.equal(output.getFloat32(write, true), Math.fround(sample * ((8 + (b & 7)) / 16)));
    }
  }
  for (let offset = 0; offset < count * 16; offset += 8) {
    let word = input.getBigUint64(a + offset - base, true);
    if (audio) word -= input.getBigUint64(b + offset - base, true);
    const first = rotate((word * 0xc2b2ae3d27d4eb4fn) & mask, tuning ^ 31);
    const expected = rotate((first * 0x9e3779b185ebca87n) & mask, -(tuning ^ 37));
    assert.equal(output.getBigUint64(hashes + offset - base, true), expected);
  }
}

function checkOutputFingerprint(name, bytes, dst, hashes, a, b, count) {
  const input = new DataView(seed.buffer);
  const output = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const luma = name === "lumaOutputFingerprint";
  for (let i = 0; i < count * 16; i += luma ? 1 : 2) {
    if (luma) {
      const mean = (input.getUint8(a + i - base) + input.getUint8(b + i - base) + 1) >> 1;
      assert.equal(output.getUint8(dst + i - base), Math.min(235, mean));
    } else if (name === "mixOutputFingerprint") {
      const mix = input.getInt16(a + i - base, true) + input.getInt16(b + i - base, true);
      assert.equal(output.getInt16(dst + i - base, true), Math.max(-32768, Math.min(32767, mix)));
    } else {
      const pair = (i & 8 ? b : a) + (i & ~15) + (i & 7) * 2 - base;
      const mean = (input.getInt16(pair, true) + input.getInt16(pair + 2, true) + 1) >> 1;
      assert.equal(output.getInt16(dst + i - base, true), mean);
    }
  }
  for (let i = 0; i < count * 16; i += 8) {
    const value = output.getBigUint64(dst + i - base, true);
    const first = BigInt.asUintN(64, (value ^ (value >> 33n)) * 0xff51afd7ed558ccdn);
    const second = BigInt.asUintN(64, (first ^ (first >> 33n)) * 0xc4ceb9fe1a85ec53n);
    assert.equal(output.getBigUint64(hashes + i - base, true), second ^ (second >> 33n));
  }
}

function checkDiamond(name, bytes, dst, mid, lo, hi, a, b, count) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const clamp16 = value => Math.max(-32768, Math.min(32767, value));
  const audio = name === "stereoClippingBands";
  const load = (ptr, offset) => audio
    ? view.getInt16(ptr + offset - base, true)
    : view.getUint8(ptr + offset - base);
  for (let offset = 0; offset < count * 16; offset += audio ? 2 : 1) {
    const x = load(a, offset), y = load(b, offset);
    const seed = audio ? clamp16(x + y) : (x + y + 1) >> 1;
    const low = audio ? Math.min(seed, 8192) : seed > 96 ? 255 : 0;
    const high = audio ? Math.max(seed, -8192) : seed > 159 ? 255 : 0;
    assert.equal(load(mid, offset), seed);
    assert.equal(load(lo, offset), low);
    assert.equal(load(hi, offset), high);
    assert.equal(load(dst, offset), audio ? clamp16(high - low) : low & ~high);
  }
}

function checkRenderedWindow(name, data, dst, mid, a, b, count) {
  const input = new DataView(seed.buffer);
  const output = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const width = name === "lumaWindow" ? 1 : name === "pcmPeakWindow" ? 2 : 4;
  const lane = (view, ptr) => width === 1 ? view.getUint8(ptr - base) :
    width === 2 ? view.getInt16(ptr - base, true) : view.getInt32(ptr - base, true);
  const render = i => {
    if (i >= 16 * count) return lane(input, mid + i);
    const x = lane(input, a + i), y = lane(input, b + i);
    if (width === 1) return Math.min(255, 24 + ((x + y + 1) >> 1));
    if (width === 2) return Math.max(-32768, Math.min(32767, x + y));
    return Math.max(x, y);
  };
  for (let i = 0; i < 16 * count; i += width) {
    assert.equal(lane(output, mid + i), render(i));
    const window = [i, i + width, i + 2 * width].map(render);
    assert.equal(lane(output, dst + i), width === 4 ? Math.min(...window) : Math.max(...window));
  }
}

const kernels = ["exposureAndHighlights", "mixAndResidual", "gainAndConjugate", "liveThree",
  "previewFingerprint", "mixFingerprint", "signalFingerprint", "stereoLevelMix", "frameHighlightChanges",
  "stereoClippingBands", "frameExposureBand",
  "pcmMixStatistics", "lumaBlendStatistics", "forwardStatisticsLive", "forwardRawHalfwordCount",
  "threeChannelFingerprint", "mixedBitselect", "mixOutputFingerprint", "lumaOutputFingerprint",
  "stereoOutputFingerprint", "lumaWindow", "pcmPeakWindow", "depthWindow"];
for (const name of kernels.filter(name => typeof plain.instance.exports[name] === "function")) {
  const a = base + 3;
  const b = base + 20007;
  const left = base + 40011;
  const right = base + 60019;
  const c = base + 80023;
  const diamond = plain.instance.exports[name].length === 7;
  const threeInputs = name === "threeChannelFingerprint" || name === "mixedBitselect";
  if (name.endsWith("Window")) {
    for (const variant of modules) for (const count of [1, 2, 5, 65, 129]) {
      const args = [left, right, a, b, count];
      const [trap, bytes] = run(variant, name, args);
      assert.ok(!trap);
      checkRenderedWindow(name, bytes, ...args);
    }
  }
  if (name.endsWith("OutputFingerprint")) {
    for (const variant of modules) {
      const args = [left, right, a, b, 129];
      const [trap, bytes] = run(variant, name, args);
      assert.ok(!trap);
      checkOutputFingerprint(name, bytes, ...args);
    }
  }
  if (runtimeFingerprint && (name === "previewFingerprint" || name === "mixFingerprint")) {
    for (const count of [0, 1, 64, 65, 129]) {
      const args = [left, right, a, b, count];
      const [trap, bytes] = run(plain, name, args);
      assert.ok(!trap);
      checkRuntimeFingerprint(name, bytes, ...args);
    }
  }
  if (diamond) {
    const args = [base + 100031, c, left, right, a, b, 129];
    const [trap, bytes] = run(plain, name, args);
    assert.ok(!trap);
    checkDiamond(name, bytes, ...args);
  }
  if (name === "signalFingerprint" || name === "threeChannelFingerprint") {
    const count = 129;
    const sources = threeInputs ? [a, b, c] : [a, b];
    const [trap, bytes] = run(plain, name, [left, right, ...sources, count]);
    assert.ok(!trap);
    checkSignal(bytes, left, right, a, b, count, threeInputs ? c : undefined);
  }
  for (const count of [0, 1, 3, 4, 5, 7, 8, 9, 31, 63, 64, 65, 127, 128, 129, 255, 256, 257, 1027]) {
    const last = limit - count * 16;
    const layouts = [
      [left, right, a, b], [left, right, a, a],
      [a, right, a, b], [b, right, a, b], [left, a, a, b],
      [a + 1, right, a, b], [left, a - 1, a, b],
      [left, b + 1, a, b], [left, left, a, b], [left, left + 1, a, b],
      [left, last, a, b], [left, last + 1, a, b],
      ...(name.endsWith("Window") ? [[left, last - 1, a, b], [left, last - 8, a, b],
        [right + count * 16, right, a, b], [right - count * 16, right, a, b]] : []),
      [left, right, last, b], [left, right, last + 1, b],
      [left, right, a, last + 1], [last + 1, right, a, b],
      [left, right, 0xfffffff8, b],
    ];
    const edgeLayouts = [
      [left, right, b, a], [left, left, b, a], [left, right, right + 1, a],
      [left, right, a + 1, a], [left, a + 1, b, a],
      [left, right, last, a], [left, right, last + 1, a],
      [left, right, b, last + 1], [left, last + 1, b, a],
    ];
    const dst = base + 80023;
    const joinLayouts = [
      [dst, left, right, a, b], [dst, left, right, a, a], [a, left, right, a, b],
      [dst, b, right, a, b], [dst, left, a, a, b], [dst, left, left, a, b],
      [right, left, right, a, b], [dst, left, left + 8, a, b],
      [a + 8, left, right, a, b], [dst, left, right, last, b],
      [dst, left, right, last + 1, b], [dst, left, right, a, last + 1],
      [dst, left, last + 1, a, b], [last + 1, left, right, a, b],
      [dst, left, right, a, 0xfffffff8],
    ];
    const scratch = base + 100031;
    const diamondLayouts = [
      ...joinLayouts.map(([d, lo, hi, x, y]) => [d, scratch, lo, hi, x, y]),
      [dst, a, left, right, a, b], [dst, a + 1, left, right, a, b],
      [dst, left, left, right, a, b], [dst, left + 2, left, right, a, b],
      [dst, last, left, right, a, b], [dst, last + 1, left, right, a, b],
      [dst, 0xfffffff8, left, right, a, b],
    ];
    const threeInputLayouts = [...layouts.map(layout => [...layout, c]),
      [left, right, a, b, a], [left, right, a, b, b + 3],
      [c, right, a, b, c], [left, c, a, b, c], [left, c + 3, a, b, c],
      [left, right, a, b, last], [left, right, a, b, last + 1], [left, right, a, b, 0xfffffff8]];
    const shapes = diamond ? diamondLayouts : threeInputs ? threeInputLayouts : plain.instance.exports[name].length === 6
      ? joinLayouts : name === "liveThree" ? edgeLayouts : layouts;
    for (const layout of shapes) {
      if (ownedMemory && layout.some(ptr => ptr < base || ptr + count * 16 > limit)) continue;
      const args = [...layout, count];
      const expected = run(plain, name, args);
      for (const candidate of candidates) {
        const [trap, bytes, value] = run(candidate, name, args);
        const label = `${candidate.path}: ${name}(${args})`;
        assert.equal(trap, expected[0], label);
        assert.equal(Buffer.compare(bytes, expected[1]), 0, label);
        assert.equal(value, expected[2], label);
      }
    }
  }
}
const cases = ownedMemory ? "owned, overlapping spans" : "overlapping and trapping calls";
console.log(`Checked ${candidates.length} variants against plain SIMD, including ${cases}`);
