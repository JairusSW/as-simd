import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const vectorPath = process.env.AS_SIMD_MX_VECTORS;
const vectors = [];

const formats = [
  { width: 4, exp: 2, mant: 1, bias: 1, maxExp: 2, last: 7 },
  { width: 6, exp: 2, mant: 3, bias: 1, maxExp: 2, last: 31 },
  { width: 6, exp: 3, mant: 2, bias: 3, maxExp: 4, last: 31 },
  { width: 8, exp: 4, mant: 3, bias: 7, maxExp: 8, last: 126 },
  { width: 8, exp: 5, mant: 2, bias: 15, maxExp: 15, last: 123 },
];
const scaleValue = code => code === 255 ? NaN : 2 ** (code - 127);
const signBit = format => 1 << (format.width - 1);
function element(code, format) {
  const sign = code & signBit(format) ? -1 : 1;
  const magnitude = code & (signBit(format) - 1);
  const exponent = magnitude >> format.mant;
  const fraction = (magnitude & ((1 << format.mant) - 1)) / 2 ** format.mant;
  if (magnitude > format.last) {
    return format.exp === 5 && fraction === 0 ? sign * Infinity : NaN;
  }
  return sign * (exponent === 0 ? fraction * 2 ** (1 - format.bias) :
    (1 + fraction) * 2 ** (exponent - format.bias));
}

function blockCodes(values, format, adjust = false) {
  const max = Math.max(...values.map(Math.abs));
  if (!Number.isFinite(max)) return [255, values.map(() => 0)];
  let exponent = Math.floor(Math.log2(max));
  if (adjust && max !== 0) {
    const unit = 2 ** format.mant;
    const significand = max / 2 ** exponent * unit;
    const lower = Math.floor(significand);
    const distance = significand - lower;
    const rounded = lower + (distance > 0.5 || (distance === 0.5 && lower % 2 !== 0) ? 1 : 0);
    if (rounded === 2 * unit || (format.last === 126 && rounded === 15)) exponent++;
  }
  const scale = max === 0 ? 127 : Math.max(0, exponent - format.maxExp + 127);
  const codes = values.map(value => {
    const target = Math.abs(value) / scaleValue(scale);
    let best = 0;
    for (let i = 1; i <= format.last; ++i) {
      const diff = Math.abs(target - element(i, format));
      const previous = Math.abs(target - element(best, format));
      if (diff < previous || diff === previous && (i & 1) === 0) best = i;
    }
    return best | (value < 0 || Object.is(value, -0) ? signBit(format) : 0);
  });
  return [scale, codes];
}

function pack(codes, width) {
  const bytes = new Uint8Array(codes.length * width / 8);
  for (const [i, code] of codes.entries()) {
    const bit = i * width;
    bytes[bit >> 3] |= code << (bit & 7);
    if ((bit & 7) + width > 8) bytes[(bit >> 3) + 1] |= code >> (8 - (bit & 7));
  }
  return bytes;
}

const f = Math.fround;
function checkDecodeScales(api, data, raw, a, aScales, dst, id, format) {
  // MX 1.1 §5.1 gives the scale NaN precedence over every private code.
  // Finite scales preserve private infinities and the sign of zero.
  const codeCount = 1 << format.width;
  const count = Math.max(32, codeCount);
  const blocks = count / 32;
  const codes = Array.from({ length: count }, (_, i) => i % codeCount);
  const elements = codes.map(code => element(code, format));
  const packed = pack(codes, format.width);
  raw.set(packed, a);
  for (let scale = 0; scale < 256; ++scale) {
    raw.fill(scale, aScales, aScales + blocks);
    api.decodeMX(dst, a, aScales, blocks, id);
    const factor = scaleValue(scale);
    const expected = vectorPath && Buffer.alloc(4 * count);
    for (const [lane, value] of elements.entries()) {
      const want = f(value * factor);
      const got = data.getFloat32(dst + 4 * lane, true);
      if (!Object.is(got, want)) {
        assert.equal(got, want, `MX format ${id}, scale ${scale}, code ${codes[lane]}`);
      }
      if (expected) {
        if (Number.isNaN(want)) expected.writeUInt32LE(0x7fc00000, 4 * lane);
        else expected.writeFloatLE(want, 4 * lane);
      }
    }
    if (expected) {
      vectors.push({
        method: "decodeMX", args: [blocks, id],
        input: Buffer.from(packed).toString("base64"),
        expected: expected.toString("base64"),
        scales: Buffer.alloc(blocks, scale).toString("base64"),
      });
    }
  }
}

function blockDot(a, b, aFormat, bFormat) {
  const lanes = [0, 0, 0, 0];
  for (let i = 0; i < 32; ++i) {
    const lane = i & 3;
    lanes[lane] = f(lanes[lane] + f(element(a[i], aFormat) * element(b[i], bFormat)));
  }
  return f(f(lanes[0] + lanes[1]) + f(lanes[2] + lanes[3]));
}

const paths = process.argv.slice(2);
if (vectorPath) assert.equal(paths.length, 1, "generate the Wago fixture from one reference run");
for (const path of paths) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.__pin(api.__new(65536, 1)) + 1;
  const src = base, dst = src + 1027, a = dst + 4099, b = a + 1027, aScales = b + 1027, bScales = aScales + 33;
  const data = new DataView(api.memory.buffer);
  const raw = new Uint8Array(api.memory.buffer);
  function record(method, format, scales, expected, blocks = 1) {
    if (!vectorPath) return;
    vectors.push({
      method, args: [blocks, format],
      input: Buffer.from(raw.subarray(src, src + 128 * blocks)).toString("base64"),
      expected: Buffer.from(expected).toString("base64"),
      scales: Buffer.from(scales).toString("base64"),
    });
  }
  function checkDot(blocks, leftFormat, rightFormat, want, context = "") {
    assert.equal(api.dotMX(a, aScales, b, bScales, blocks, leftFormat, rightFormat), want,
      `dotMX format ${leftFormat} × ${rightFormat}, ${blocks} blocks ${context}`);
    if (!vectorPath) return;
    const parts = [
      raw.subarray(a, a + blocks * 4 * formats[leftFormat].width),
      raw.subarray(aScales, aScales + blocks),
      raw.subarray(b, b + blocks * 4 * formats[rightFormat].width),
      raw.subarray(bScales, bScales + blocks),
    ];
    let offset = 0;
    const pointers = parts.map(part => {
      const start = offset;
      offset += part.length;
      return start;
    });
    const expected = Buffer.alloc(4);
    expected.writeFloatLE(want);
    vectors.push({
      method: "dotMX", args: [...pointers, blocks, leftFormat, rightFormat],
      input: Buffer.concat(parts).toString("base64"),
      expected: expected.toString("base64"),
    });
  }
  for (let code = 0; code < 256; ++code) {
    const expected = scaleValue(code);
    assert.equal(api.decodeUE8M0(code), expected);
    assert.equal(api.decodeE8M0(code), expected);
  }

  for (const [id, format] of formats.entries()) {
    const stride = 4 * format.width;
    assert.equal(api.mxBlockBytes(id), stride);

    checkDecodeScales(api, data, raw, a, aScales, dst, id, format);

    const cases = [
      Array.from({ length: 32 }, (_, i) => i % 2 ? -0 : 0),
      Array.from({ length: 32 }, (_, i) => f((i - 17) * 0.0390625)),
      Array.from({ length: 32 }, (_, i) => f((i - 17) * 2 ** -145)),
      Array.from({ length: 32 }, (_, i) => f((i - 17) * 2 ** 122)),
      Array.from({ length: 32 }, (_, i) => i === 7 ? NaN : i),
      Array.from({ length: 32 }, (_, i) => i === 4 ? -Infinity : i),
      Array.from({ length: 32 }, (_, i) => f((i - 16) * 2 ** -17)),
      Array.from({ length: 32 }, (_, i) => f(2 ** format.maxExp * (i - 15) / 16)),
      ...[0, 9, 18, 31].map(lane =>
        Array.from({ length: 32 }, (_, i) => i === lane ? -(2 - 2 ** -23) * 2 ** 127 : f((i - 16) * 2 ** 120))),
    ];
    cases.flat().forEach((value, i) => data.setFloat32(src + 4 * i, value, true));
    raw.fill(0x6d, a - 1, a + stride * cases.length + 1);
    for (const adjusted of [false, true]) {
      const method = adjusted ? "encodeMXAdjusted" : "encodeMX";
      const expected = new Uint8Array(stride * cases.length);
      const scales = cases.map((values, i) => {
        const [scale, codes] = blockCodes(values, format, adjusted);
        expected.set(pack(codes, format.width), stride * i);
        return scale;
      });
      api[method](a, aScales, src, cases.length, id);
      assert.deepEqual(raw.slice(aScales, aScales + cases.length), Uint8Array.from(scales), method + " scales, format " + id);
      assert.deepEqual(raw.slice(a, a + expected.length), expected, method + " codes, format " + id);
      assert.equal(raw[a - 1], 0x6d);
      assert.equal(raw[a + expected.length], 0x6d);
      record(method, id, scales, expected, cases.length);
    }

    // Check both adjustment transitions and their neighboring binary32
    // values at every normal exponent, including scales that clamp to zero.
    const boundaries = [2 - 2 ** (-format.mant - 1)];
    if (id === 3) boundaries.push(1.8125);
    for (let exponent = -126; exponent <= 127; ++exponent) {
      for (const boundary of boundaries) {
        data.setFloat32(src, boundary * 2 ** exponent, true);
        const bits = data.getUint32(src, true);
        for (const delta of [-1, 0, 1]) {
          data.setUint32(src, (bits + delta) | 0x80000000, true);
          const values = Array.from({ length: 32 }, (_, lane) => lane === 0
            ? data.getFloat32(src, true) : f((lane - 16) * 2 ** (exponent - 5)));
          values.forEach((value, lane) => data.setFloat32(src + 4 * lane, value, true));
          const [scale, codes] = blockCodes(values, format, true);
          api.encodeMXAdjusted(a, aScales, src, 1, id);
          assert.equal(raw[aScales], scale, `adjusted format ${id}, exponent ${exponent}, offset ${delta}`);
          assert.deepEqual(raw.slice(a, a + stride), pack(codes, format.width));
          record("encodeMXAdjusted", id, [scale], pack(codes, format.width));
        }
      }
    }

    // MX 1.1 §6.3. The scale and private codes here come from the
    // format tables, independent of the search oracle above.
    const [halfBinade, fullBinade] = [[4, 6], [16, 24], [24, 28], [112, 120], [116, 120]][id];
    for (const method of ["encodeMX", "encodeMXAdjusted"]) {
      for (const [maximum, scale, code] of [
        [2 ** (format.maxExp - 128), 0, halfBinade],
        [2 ** (format.maxExp - 127), 0, fullBinade],
        [2 ** (format.maxExp - 126), 1, fullBinade],
        [2 ** format.maxExp, 127, fullBinade],
        [2 ** 127, 254 - format.maxExp, fullBinade],
      ]) {
        raw.fill(0, src, src + 128);
        data.setFloat32(src, maximum, true);
        data.setFloat32(src + 124, -maximum, true);
        const codes = new Array(32).fill(0);
        codes[0] = code;
        codes[31] = code | signBit(format);
        const expected = pack(codes, format.width);
        api[method](a, aScales, src, 1, id);
        assert.equal(raw[aScales], scale, `${method} format ${id}, maximum ${maximum}`);
        assert.deepEqual(raw.slice(a, a + stride), expected);
        record(method, id, [scale], expected);
      }

      // Use raw source bits so storing through JS cannot quiet a signaling
      // NaN. A nonfinite input in any lane makes the shared scale NaN.
      const empty = new Uint8Array(stride);
      for (const bits of [0x7f800000, 0xff800000, 0x7fc00001, 0xffc12345, 0x7f800001, 0xff800001]) {
        for (let lane = 0; lane < 32; ++lane) {
          raw.fill(0, src, src + 128);
          data.setFloat32(src + 4 * ((lane + 1) % 32), -1, true);
          data.setUint32(src + 4 * lane, bits, true);
          raw.fill(0x6d, a, a + stride);
          api[method](a, aScales, src, 1, id);
          assert.equal(raw[aScales], 255, `${method} format ${id}, 0x${bits.toString(16)} in lane ${lane}`);
          assert.deepEqual(raw.slice(a, a + stride), empty);
          record(method, id, [255], empty);
        }
      }
    }

    // Check ties and their adjacent FP32 inputs after selecting the block
    // scale. Include scales where the original inputs are FP32 subnormals.
    const neighbor = new DataView(new ArrayBuffer(4));
    for (const exponent of [-127, -126, -97, 0, 40, 100, 127 - format.maxExp]) {
      const factor = 2 ** exponent;
      for (let code = 0; code < format.last; ++code) {
        const midpoint = (element(code, format) + element(code + 1, format)) * factor / 2;
        neighbor.setFloat32(0, midpoint, true);
        const bits = neighbor.getUint32(0, true);
        const values = new Array(32).fill(0);
        values[31] = 2 ** format.maxExp * factor;
        for (const offset of [-1, 0, 1]) {
          neighbor.setUint32(0, bits + offset, true);
          const value = neighbor.getFloat32(0, true);
          values[2 * (offset + 1)] = value;
          values[2 * (offset + 1) + 1] = -value;
        }
        values.forEach((value, i) => data.setFloat32(src + 4 * i, value, true));
        const [scale, codes] = blockCodes(values, format);
        api.encodeMX(a, aScales, src, 1, id);
        assert.equal(raw[aScales], scale);
        assert.deepEqual(raw.slice(a, a + stride), pack(codes, format.width));
        record("encodeMX", id, [scale], pack(codes, format.width));
      }
    }

    // A missing source suffix traps before writing its scale. A short
    // destination keeps the scale and the codes of the completed groups.
    raw[aScales] = 0x6d;
    assert.throws(() => api.encodeMX(a, aScales, raw.length - 124, 1, id), WebAssembly.RuntimeError);
    assert.equal(raw[aScales], 0x6d);
    const finiteInput = new Array(32).fill(1.25);
    finiteInput.forEach((value, i) => data.setFloat32(src + 4 * i, value, true));
    const [scale, codes] = blockCodes(finiteInput, format);
    const partial = raw.length - stride / 2;
    assert.throws(() => api.encodeMX(partial, aScales, src, 1, id), WebAssembly.RuntimeError);
    assert.equal(raw[aScales], scale);
    assert.deepEqual(raw.slice(partial), pack(codes, format.width).subarray(0, stride / 2));

    // Writing the scale can change a source before quantization if the
    // spans alias. Here it changes the first finite input into a NaN.
    raw.fill(0, src, src + 128);
    data.setUint32(src, 0x7f000000, true);
    api.encodeMX(a, src + 2, src, 1, id);
    assert.equal(raw[src + 2], 254 - format.maxExp);
    const aliasCodes = new Array(32).fill(0);
    aliasCodes[0] = id === 3 ? 0x7f : id === 4 ? 0x7e : 0;
    assert.deepEqual(raw.slice(a, a + stride), pack(aliasCodes, format.width));

    // Exhaust every possible scale and encoded element in full-sized blocks.
    const variants = 1 << format.width;
    for (let scale = 0; scale < 256; ++scale) {
      raw[aScales] = scale;
      for (let first = 0; first < variants; first += 32) {
        const codes = Array.from({ length: 32 }, (_, i) => (first + i) % variants);
        const end = raw.length - stride;
        raw.set(pack(codes, format.width), end);
        raw[dst + 128] = 0x6d;
        api.decodeMX(dst, end, aScales, 1, id);
        codes.forEach((code, i) => assert.equal(data.getFloat32(dst + 4 * i, true),
          f(element(code, format) * scaleValue(scale))));
        assert.equal(raw[dst + 128], 0x6d);
      }
    }
    // A NaN scale supplies the whole result without reading packed elements.
    api.decodeMX(dst, raw.length, aScales, 1, id);
    for (let i = 0; i < 32; ++i) assert.ok(Number.isNaN(data.getFloat32(dst + 4 * i, true)));

    // Traps expose the prefix written before scaling. The fused path must
    // leave the same prefix as the two-pass decoder.
    const finite = new Array(32).fill(1);
    const encoded = pack(finite, format.width);
    const partialSrc = raw.length - (id === 0 ? 8 : format.width / 2);
    raw[aScales] = 129;
    raw.set(encoded.subarray(0, raw.length - partialSrc), partialSrc);
    assert.throws(() => api.decodeMX(dst, partialSrc, aScales, 1, id), WebAssembly.RuntimeError);
    assert.equal(data.getFloat32(dst, true), element(1, format));
    const partialDst = raw.length - 64;
    raw.set(encoded, src);
    assert.throws(() => api.decodeMX(partialDst, src, aScales, 1, id), WebAssembly.RuntimeError);
    assert.equal(data.getFloat32(partialDst, true), element(1, format));

    raw.set(encoded, src);
    api.decodeFloats(src + 1, src, 32, id);
    const overlap = Array.from({ length: 32 }, (_, i) => data.getFloat32(src + 1 + 4 * i, true));
    raw.set(encoded, src);
    api.decodeMX(src + 1, src, aScales, 1, id);
    for (let i = 0; i < overlap.length; ++i)
      assert.equal(data.getFloat32(src + 1 + 4 * i, true), f(overlap[i] * 4));

    api.encodeMX(raw.length, raw.length, raw.length, 0, id);
    assert.equal(api.dotMX(raw.length, raw.length, raw.length, raw.length, 0, id, id), 0);
  }

  const leftScales = [115, 128, 0, 146], rightScales = [128, 130, 41, 120];
  for (const [i, aFormat] of formats.entries()) for (const [j, bFormat] of formats.entries()) {
    const lhsCodes = Array.from({ length: 32 }, (_, lane) =>
      ((lane * 23 + 7) % (aFormat.last + 1)) | ((lane & 1) ? signBit(aFormat) : 0));
    const rhsCodes = Array.from({ length: 32 }, (_, lane) =>
      ((lane * 13 + 5) % (bFormat.last + 1)) | ((lane & 2) ? signBit(bFormat) : 0));
    const lhs = pack(lhsCodes, aFormat.width), rhs = pack(rhsCodes, bFormat.width);
    const lhsEnd = raw.length - lhs.length, rhsEnd = raw.length - rhs.length;
    const expected = blockDot(lhsCodes, rhsCodes, aFormat, bFormat);
    raw[aScales] = 127;
    raw[bScales] = 127;
    raw.set(lhs, lhsEnd);
    raw.set(rhs, b);
    assert.equal(api.dotMX(lhsEnd, aScales, b, bScales, 1, i, j), expected);
    assert.throws(() => api.dotMX(lhsEnd + 1, aScales, b, bScales, 1, i, j), WebAssembly.RuntimeError);
    raw.set(lhs, a);
    raw.set(rhs, rhsEnd);
    assert.equal(api.dotMX(a, aScales, rhsEnd, bScales, 1, i, j), expected);
    assert.throws(() => api.dotMX(a, aScales, rhsEnd + 1, bScales, 1, i, j), WebAssembly.RuntimeError);

    raw.set(leftScales, aScales);
    raw.set(rightScales, bScales);
    let total = 0;
    for (const [block, left] of leftScales.entries()) {
      const aCodes = Array.from({ length: 32 }, (_, lane) =>
        ((lane * 19 + block * 11 + i) % (aFormat.last + 1)) | ((lane & 1) ? signBit(aFormat) : 0));
      const bCodes = Array.from({ length: 32 }, (_, lane) =>
        ((lane * 17 + block * 13 + j) % (bFormat.last + 1)) | ((lane & 2) ? signBit(bFormat) : 0));
      raw.set(pack(aCodes, aFormat.width), a + 4 * aFormat.width * block);
      raw.set(pack(bCodes, bFormat.width), b + 4 * bFormat.width * block);
      total += blockDot(aCodes, bCodes, aFormat, bFormat) * scaleValue(left) * scaleValue(rightScales[block]);
    }
    checkDot(leftScales.length, i, j, f(total));
    raw[aScales + 1] = 255;
    checkDot(leftScales.length, i, j, NaN);
    raw[aScales + 1] = leftScales[1];
    raw[bScales + 2] = 255;
    checkDot(leftScales.length, i, j, NaN);
  }

  // MX 1.1 §6.2 leaves precision open. Pin our FP64 accumulation and
  // final binary32 rounding using one exact signed power of two per block.
  const least = 2 ** -149;
  const normal = 2 ** -126;
  const largest = 2 ** 128 - 2 ** 104;
  const roundingCases = [
    [[[1, -150]], 0],
    [[[-1, -150]], -0],
    [[[1, -150], [1, -150]], least],
    [[[1, -149], [1, -150]], 2 * least],
    [[[1, -126], [-1, -150]], normal],
    [[[1, -126], [-1, -149], [-1, -150]], normal - 2 * least],
    [[[1, 128], [-1, 104], [1, 102]], largest],
    [[[1, 128], [-1, 103]], Infinity],
    [[[-1, 128], [1, 103]], -Infinity],
    [[[1, 254], [-1, 254], [1, -149]], least],
    [[[1, 200], [1, 0], [-1, 200], [1, -149]], least],
    [[[1, 200], [1, 0], [-1, 200], [1, -149], [1, 200], [-1, 200], [1, 0], [-1, 0]], 0],
  ];
  for (const [i, aFormat] of formats.entries()) for (const [j, bFormat] of formats.entries()) {
    const lhs = new Array(32).fill(0), rhs = new Array(32).fill(0);
    lhs[31] = aFormat.bias << aFormat.mant;
    for (const [terms, want] of roundingCases) {
      for (const [block, [sign, exponent]] of terms.entries()) {
        rhs[31] = (bFormat.bias << bFormat.mant) | (sign < 0 ? signBit(bFormat) : 0);
        raw.set(pack(lhs, aFormat.width), a + block * 4 * aFormat.width);
        raw.set(pack(rhs, bFormat.width), b + block * 4 * bFormat.width);
        const leftExponent = Math.floor(exponent / 2);
        raw[aScales + block] = leftExponent + 127;
        raw[bScales + block] = exponent - leftExponent + 127;
      }
      checkDot(terms.length, i, j, want, `with signed powers ${JSON.stringify(terms)}`);
    }
  }

  // Exercise the full block exponent range with signed, zero, and fractional
  // E2M1 sums. Odd multipliers also exercise the significand construction.
  const lhsFP4 = Array.from({ length: 32 }, (_, i) => (i * 5 + 1) & 7);
  raw.set(pack(lhsFP4, 4), a);
  for (const rhsFP4 of [
    lhsFP4,
    lhsFP4.map(code => code ^ 8),
    lhsFP4.map((code, i) => i < 16 ? code : code ^ 8),
    Array.from({ length: 32 }, (_, i) => i === 0 ? 9 : 0),
  ]) {
    raw.set(pack(rhsFP4, 4), b);
    const dot = blockDot(lhsFP4, rhsFP4, formats[0], formats[0]);
    for (let exponent = -254; exponent <= 254; ++exponent) {
      const left = Math.max(0, exponent);
      const right = Math.min(254, exponent + 254);
      raw[aScales] = left;
      raw[bScales] = right;
      checkDot(1, 0, 0, f(dot * 2 ** exponent), `at combined exponent ${exponent}`);
    }
  }

  // A finite UE8M0 scale leaves a private FP8 NaN or infinity intact.
  // Exercise each operand independently, including widened mixed pairs.
  raw[aScales] = 0;
  raw[bScales] = 254;
  for (const [other, format] of formats.entries()) {
    for (const exceptional of [3, 4]) {
      const fp8 = formats[exceptional];
      for (const [code, otherCode, want] of exceptional === 3
        ? [[0x7f, 1, NaN], [0xff, 0, NaN]]
        : [[0x7d, 1, NaN], [0xfc, 1, -Infinity], [0x7c, 1, Infinity], [0x7c, 0, NaN]]) {
        const special = new Array(32).fill(0);
        const ordinary = new Array(32).fill(0);
        special[31] = code;
        ordinary[31] = otherCode;
        const left = pack(special, fp8.width), right = pack(ordinary, format.width);
        raw.set(left, a);
        raw.set(right, b);
        checkDot(1, exceptional, other, want);
        raw.set(right, a);
        raw.set(left, b);
        checkDot(1, other, exceptional, want);
      }
    }
  }

  raw.fill(0x22, a, a + 32);
  raw.fill(0x22, b, b + 16);
  raw.fill(0xaa, b + 16, b + 32);
  raw.fill(254, aScales, aScales + 2);
  raw.fill(254, bScales, bScales + 2);
  checkDot(2, 0, 0, 0);
  checkDot(1, 0, 0, Infinity);
  raw.fill(0xaa, b, b + 16);
  checkDot(1, 0, 0, -Infinity);

  // Code 254 is finite even when it shares a packed scale word with 255.
  // Exercise every position in a four-block group and its scalar tail.
  const leftGroup = [254, 0, 254, 0, 254];
  const rightGroup = [0, 254, 0, 254, 0];
  raw.fill(0x22, a, a + 16 * leftGroup.length);
  raw.fill(0x22, b, b + 16 * rightGroup.length);
  raw.set(leftGroup, aScales);
  raw.set(rightGroup, bScales);
  checkDot(leftGroup.length, 0, 0, 160, "with minimum and maximum finite scales");
  for (const [ptr, group] of [[aScales, leftGroup], [bScales, rightGroup]]) {
    for (const [block, code] of group.entries()) {
      raw[ptr + block] = 255;
      checkDot(group.length, 0, 0, NaN, `with a NaN scale in block ${block}`);
      raw[ptr + block] = code;
    }
  }

  // Put each finite exponent sum in each packed halfword position.
  // Adjacent blocks have different signs and magnitudes so a carry or
  // permutation between exponent lanes changes the result.
  const signedFP4 = [
    lhsFP4,
    lhsFP4.map(code => code ^ 8),
    Array.from({ length: 32 }, (_, i) => (i * 3 + 2) & 7),
    Array.from({ length: 32 }, (_, i) => i === 0 ? 9 : 0),
  ];
  const blockSums = signedFP4.map((codes, block) => {
    raw.set(pack(lhsFP4, 4), a + block * 16);
    raw.set(pack(codes, 4), b + block * 16);
    return blockDot(lhsFP4, codes, formats[0], formats[0]);
  });
  for (let sum = 0; sum <= 508; ++sum) {
    let expected = 0;
    for (let block = 0; block < 4; ++block) {
      const exponent = (sum + block * 127) % 509;
      const low = Math.max(0, exponent - 254);
      const high = exponent - low;
      raw[aScales + block] = block & 1 ? low : high;
      raw[bScales + block] = block & 1 ? high : low;
      expected += blockSums[block] * 2 ** (exponent - 254);
    }
    checkDot(4, 0, 0, f(expected), `with four distinct sums starting at ${sum}`);
  }

  const endOfMemory = raw.byteLength;
  raw[aScales] = 255;
  raw[bScales] = 127;
  assert.ok(Number.isNaN(api.dotMX(endOfMemory, aScales, b, bScales, 1, 0, 0)));
  raw[aScales] = 127;
  raw[bScales] = 255;
  assert.ok(Number.isNaN(api.dotMX(endOfMemory, aScales, b, bScales, 1, 0, 0)));
  raw[bScales] = 127;
  assert.throws(() => api.dotMX(endOfMemory, aScales, b, bScales, 1, 0, 0), WebAssembly.RuntimeError);
  raw.fill(0x22, a, a + 128);
  raw.fill(0x22, b, b + 128);
  raw.fill(127, aScales, aScales + 8);
  raw.fill(127, endOfMemory - 8);
  assert.equal(api.dotMX(a, aScales, b, endOfMemory - 8, 8, 0, 0), 256);
  raw[endOfMemory - 1] = 255;
  assert.ok(Number.isNaN(api.dotMX(endOfMemory, aScales, b, endOfMemory - 1, 4, 0, 0)));
  assert.throws(() => api.dotMX(endOfMemory, aScales, b, endOfMemory - 4, 4, 0, 0), WebAssembly.RuntimeError);
  raw[endOfMemory - 4] = 255;
  assert.ok(Number.isNaN(api.dotMX(endOfMemory, aScales, b, endOfMemory - 4, 4, 0, 0)));
  assert.throws(() => api.mxBlockBytes(5), WebAssembly.RuntimeError);
  assert.throws(() => api.mxBlockBytes(6), WebAssembly.RuntimeError);
  console.log(path + " matched all UE8M0/element pairs, both MX scaling policies, and all 25 MX floating-point dot pairs.");
}
if (vectorPath) writeFileSync(vectorPath, JSON.stringify(vectors));
