import assert from "node:assert/strict";
import { checkExactArithmetic } from "./exact-arithmetic.mjs";
import { readFileSync, writeFileSync } from "node:fs";

const formats = [
  ["E2M1", 2, 1, 1, "finite"],
  ["E2M3", 2, 3, 1, "finite"],
  ["E3M2", 3, 2, 3, "finite"],
  ["E4M3FN", 4, 3, 7, "fn"],
  ["E5M2", 5, 2, 15, "ieee"],
  ["F16", 5, 10, 15, "ieee"],
  ["BF16", 8, 7, 127, "ieee"],
];
const scratch = new DataView(new ArrayBuffer(4));
const fromBits = bits => { scratch.setUint32(0, bits); return scratch.getFloat32(0); };
const toBits = value => { scratch.setFloat32(0, value); return scratch.getUint32(0); };
const exact = (x, y) => assert.equal(x, y);

function referenceDecode(code, [, exponentBits, fractionBits, bias, kind]) {
  const signBit = 2 ** (exponentBits + fractionBits);
  const sign = code >= signBit ? -1 : 1;
  const magnitude = code % signBit;
  const scale = 2 ** fractionBits;
  const exponent = Math.floor(magnitude / scale);
  const fraction = (magnitude % scale) / scale;
  if (exponent === 2 ** exponentBits - 1 && kind === "ieee")
    return fraction === 0 ? sign * Infinity : NaN;
  if (magnitude === signBit - 1 && kind === "fn") return NaN;
  return sign * (exponent === 0 ? fraction * 2 ** (1 - bias) : (1 + fraction) * 2 ** (exponent - bias));
}

function referenceEncode(value, magnitudes, max, overflow, nan, signBit) {
  if (Number.isNaN(value)) return nan;
  const sign = value < 0 || Object.is(value, -0) ? signBit : 0;
  const magnitude = Math.abs(value);
  if (magnitude > magnitudes[max + 1]) return sign | overflow;
  let lo = 0, hi = max + 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (magnitudes[mid] <= magnitude) lo = mid;
    else hi = mid;
  }
  const midpoint = (magnitudes[lo] + magnitudes[hi]) / 2;
  const rounded = magnitude < midpoint || magnitude === midpoint && lo % 2 === 0 ? lo : hi;
  return sign | (rounded > max ? overflow : rounded);
}

function expectedNaN(bits, id) {
  if (id === 6) return (bits >>> 16) | 0x40;
  if (id === 5) return 0x7e00;
  if (id === 4) return 0x7e;
  if (id === 3) return 0x7f;
  return 0;
}

function checkFloat64Narrowing(call, memory, src, dst, record) {
  const scratch64 = new DataView(new ArrayBuffer(8));
  const bitsOf = value => {
    scratch64.setFloat64(0, value);
    return scratch64.getBigUint64(0);
  };
  const sign64 = 1n << 63n;
  const infinity64 = 0x7ff0000000000000n;
  for (const [id, spec] of formats.entries()) {
    const [name, exponentBits, fractionBits, , kind] = spec;
    const sign = 1 << (exponentBits + fractionBits);
    const max = kind === "ieee" ? sign - (1 << fractionBits) - 1 : kind === "fn" ? sign - 2 : sign - 1;
    const maxValue = referenceDecode(max, spec);
    const nextValue = maxValue + (maxValue - referenceDecode(max - 1, spec));
    for (const saturate of [false, true]) {
      const overflow = kind === "finite" || saturate && (id === 3 || id === 4) ? max : max + 1;
      const cases = [];
      const addSigns = (bits, code) => cases.push([bits, code], [bits | sign64, code | sign]);
      for (let lower = 0; lower <= max; ++lower) {
        const low = referenceDecode(lower, spec);
        const high = lower === max ? nextValue : referenceDecode(lower + 1, spec);
        const mid = bitsOf((low + high) / 2);
        const upper = lower === max ? overflow : lower + 1;
        addSigns(mid - 1n, lower);
        addSigns(mid, lower & 1 ? upper : lower);
        addSigns(mid + 1n, upper);
      }
      addSigns(0n, 0);
      addSigns(1n, 0);
      addSigns(0x000fffffffffffffn, 0);
      addSigns(infinity64 - 1n, overflow);
      addSigns(infinity64, overflow);
      for (const bits of [infinity64 | 1n, infinity64 | (0x25n << 45n), infinity64 | (0x67n << 45n)]) {
        if (id === 6) addSigns(bits, 0x7fc0 | Number((bits >> 45n) & 0x3fn));
        else cases.push([bits, expectedNaN(0x7f800001, id)], [bits | sign64, expectedNaN(0x7f800001, id)]);
      }
      // Keep each batch within the check harness's disjoint scratch spans.
      for (let start = 0; start < cases.length; start += 8192) {
        const batch = cases.slice(start, start + 8192);
        const input = Buffer.alloc(batch.length * 8);
        const output = Buffer.alloc(batch.length * 2);
        for (const [i, [bits, code]] of batch.entries()) {
          input.writeBigUInt64LE(bits, 8 * i);
          output.writeUInt16LE(code, 2 * i);
        }
        const args = [batch.length, id, +saturate];
        memory.set(input, src);
        memory[dst - 1] = memory[dst + output.length] = 0xa5;
        call("checkFloat64Codes", dst, src, ...args);
        const actual = Buffer.from(memory.subarray(dst, dst + output.length));
        if (!actual.equals(output)) {
          const lane = batch.findIndex(([, code], i) => actual.readUInt16LE(2 * i) !== code);
          const [bits, code] = batch[lane];
          assert.equal(actual.readUInt16LE(2 * lane), code, `${name} from binary64 0x${bits.toString(16)}`);
        }
        exact(memory[dst - 1], 0xa5);
        exact(memory[dst + output.length], 0xa5);
        record?.("checkFloat64Codes", args, input, output);
      }
    }
  }
  // Just above 0.25 rounds up directly, while demoting to FP32 lands on the tie.
  exact(call("encodeFloat64", 0.25 + 2 ** -54, 0), 1);
  exact(call("encodeFloat", Math.fround(0.25 + 2 ** -54), 0), 0);
}

function checkFloat16Boundaries(call, data, memory, src, dst, record) {
  // Literal binary32 halfway values and their two adjacent destination
  // codes. Test both signs and the immediately neighboring binary32 values.
  const boundaries = [
    [5, [
      [0x33000000, 0x0000, 0x0001], // Zero / least subnormal
      [0x33c00000, 0x0001, 0x0002], // Odd subnormal rounds up at the tie
      [0x387fe000, 0x03ff, 0x0400], // Largest subnormal / least normal
      [0x3f801000, 0x3c00, 0x3c01], // Even normal rounds down at the tie
      [0x3f803000, 0x3c01, 0x3c02], // Odd normal rounds up at the tie
      [0x477ff000, 0x7bff, 0x7c00], // Largest finite / infinity
    ]],
    [6, [
      [0x00008000, 0x0000, 0x0001],
      [0x00018000, 0x0001, 0x0002],
      [0x007f8000, 0x007f, 0x0080],
      [0x3f808000, 0x3f80, 0x3f81],
      [0x3f818000, 0x3f81, 0x3f82],
      [0x7f7f8000, 0x7f7f, 0x7f80],
    ]],
  ];
  for (const [format, rows] of boundaries) {
    const cases = rows.flatMap(([mid, lower, upper]) => {
      const tie = lower & 1 ? upper : lower;
      return [[mid - 1, lower], [mid, tie], [mid + 1, upper]].flatMap(([bits, code]) =>
        [[bits, code], [bits | 0x80000000, code | 0x8000]]);
    });
    // Leave a scalar tail after the mixed vector groups and check -0 bits.
    cases.push([0x80000000, 0x8000]);
    const expected = Buffer.alloc(cases.length * 2);
    for (const [lane, [bits, code]] of cases.entries()) {
      data.setUint32(src + 4 * lane, bits, true);
      expected.writeUInt16LE(code, 2 * lane);
    }
    for (const saturate of [0, 1]) {
      for (const [bits, code] of cases) {
        assert.equal(call("encodeFloat", fromBits(bits), format, saturate), code,
          `${formats[format][0]} scalar rounding at 0x${(bits >>> 0).toString(16)}`);
      }
      const args = [cases.length, format, saturate];
      const end = memory.length - expected.length;
      memory[end - 1] = 0xa5;
      call("encodeFloats", end, src, ...args);
      assert.deepEqual(memory.subarray(end), Uint8Array.from(expected), `${formats[format][0]} boundary codes`);
      exact(memory[end - 1], 0xa5);
      record?.("encodeFloats", args, memory.subarray(src, src + 4 * cases.length), expected);
    }
  }
}

function checkBF16BufferRounding(call, data, memory, src, dst, record) {
  const count = 65536;
  const expected = new Uint8Array(2 * count);
  // Sweep every retained halfword, rotating lane positions across discarded
  // halves. Adjacent lanes can have unrelated signs, parities, and NaN status.
  for (const [phase, low] of [0, 1, 0x7ffe, 0x7fff, 0x8000, 0x8001, 0xfffe, 0xffff].entries()) {
    for (let lane = 0; lane < count; ++lane) {
      const upper = (lane * 40503 + phase) & 0xffff;
      const magnitude = upper & 0x7fff;
      const nan = magnitude > 0x7f80 || magnitude === 0x7f80 && low !== 0;
      const increment = low > 0x8000 || low === 0x8000 && (upper & 1) !== 0;
      const code = nan ? upper | 0x40 : upper + Number(increment);
      data.setUint32(src + 4 * lane, (upper << 16) | low, true);
      expected[2 * lane] = code & 255;
      expected[2 * lane + 1] = code >>> 8;
    }
    memory[dst - 1] = memory[dst + expected.length] = 0xa5;
    call("encodeFloats", dst, src, count, 6, false);
    assert.deepEqual(memory.subarray(dst, dst + expected.length), expected, `BF16 low word ${low}`);
    exact(memory[dst - 1], 0xa5);
    exact(memory[dst + expected.length], 0xa5);
    record?.("encodeFloats", [count, 6, 0], memory.subarray(src, src + 4 * count), expected);
  }

  // The first narrow store completes before the second scalar access traps.
  const end = memory.length;
  data.setUint32(end - 4, 0xbf800000, true);
  memory.fill(0xa5, dst, dst + 4);
  assert.throws(() => call("encodeFloats", dst, end - 4, 2, 6, false), WebAssembly.RuntimeError);
  exact(data.getUint16(dst, true), 0xbf80);
  exact(data.getUint16(dst + 2, true), 0xa5a5);
  data.setUint32(src, 0x3f800000, true);
  assert.throws(() => call("encodeFloats", end - 2, src, 2, 6, false), WebAssembly.RuntimeError);
  exact(data.getUint16(end - 2, true), 0x3f80);
}

function checkOFP8Boundaries(call, data, memory, src, dst, record) {
  // OFP8 1.1 Appendix A and Table 3. These codes are independent of the
  // search oracle below. Each row covers the same boundary in FP32, F16,
  // and BF16, using the adjacent representable value of each source.
  const cases = [
    [3, [
      // FP32        F16     BF16    SAT   NONSAT
      [0x00000000, 0x0000, 0x0000, 0x00, 0x00],
      [0x3a7fffff, 0x13ff, 0x3a7f, 0x00, 0x00], // Below half the least subnormal
      [0x3a800000, 0x1400, 0x3a80, 0x00, 0x00],
      [0x3a800001, 0x1401, 0x3a81, 0x01, 0x01],
      [0x43e00000, 0x5f00, 0x43e0, 0x7e, 0x7e], // 448
      [0x43e7ffff, 0x5f3f, 0x43e7, 0x7e, 0x7e],
      [0x43e80000, 0x5f40, 0x43e8, 0x7e, 0x7e], // 464, ties down
      [0x43e80001, 0x5f41, 0x43e9, 0x7e, 0x7f],
      [0x7f800000, 0x7c00, 0x7f80, 0x7e, 0x7f],
    ]],
    [4, [
      [0x00000000, 0x0000, 0x0000, 0x00, 0x00],
      [0x36ffffff, 0x007f, 0x36ff, 0x00, 0x00],
      [0x37000000, 0x0080, 0x3700, 0x00, 0x00],
      [0x37000001, 0x0081, 0x3701, 0x01, 0x01],
      [0x47600000, 0x7b00, 0x4760, 0x7b, 0x7b], // 57,344
      [0x476fffff, 0x7b7f, 0x476f, 0x7b, 0x7b],
      [0x47700000, 0x7b80, 0x4770, 0x7b, 0x7c], // 61,440, ties up
      [0x47700001, 0x7b81, 0x4771, 0x7b, 0x7c],
      [0x7f800000, 0x7c00, 0x7f80, 0x7b, 0x7c],
    ]],
  ];
  for (const [destination, rows] of cases) {
    for (const saturate of [true, false]) {
      for (const [column, source, bytes] of [[0, null, 4], [1, 5, 2], [2, 6, 2]]) {
        const expected = new Uint8Array(rows.length * 2);
        let lane = 0;
        for (const row of rows) {
          for (const negative of [false, true]) {
            const bits = row[column] | (negative ? (source === null ? 0x80000000 : 0x8000) : 0);
            // OFP8 leaves the NaN sign up to the implementation. as-simd
            // retains the input sign on E4M3 overflow.
            const want = row[saturate ? 3 : 4] | (negative ? 0x80 : 0);
            expected[lane] = want;
            if (source === null) {
              data.setUint32(src + 4 * lane, bits, true);
              exact(call("encodeFloat", fromBits(bits), destination, saturate), want);
            } else {
              data.setUint16(src + 2 * lane, bits, true);
              exact(call("convertFloat16ToFP8", bits, source, destination, saturate), want);
            }
            ++lane;
          }
        }
        const method = source === null ? "encodeFloats" : "convertFloat16BufferToFP8";
        const args = source === null
          ? [lane, destination, +saturate]
          : [lane, source, destination, +saturate];
        call(method, dst, src, ...args);
        assert.deepEqual(memory.slice(dst, dst + lane), expected, `${method} OFP8 boundary codes`);
        record?.(method, args, memory.subarray(src, src + bytes * lane), expected);
      }
    }
  }
}

function checkFP8Conversions(call, data, memory, src, dst, record) {
  for (const source of [5, 6]) {
    for (let code = 0; code < 65536; ++code) data.setUint16(src + 2 * code, code, true);
    for (const [format, max, next, nan] of [[3, 0x7e, 480, 0x7f], [4, 0x7b, 65536, 0x7e]]) {
      // An unbounded exponent gives one extra finite candidate beyond the
      // largest representable encoding. Rounding to it triggers overflow.
      const magnitudes = Array.from({ length: max + 1 }, (_, code) => referenceDecode(code, formats[format]));
      magnitudes.push(next);
      for (const saturate of [true, false]) {
        const overflow = saturate ? max : max + 1;
        const expected = Uint8Array.from({ length: 65536 }, (_, code) =>
          referenceEncode(referenceDecode(code, formats[source]), magnitudes, max, overflow, nan, 0x80));
        record?.("convertFloat16BufferToFP8", [65536, source, format, +saturate],
          memory.subarray(src, src + 2 * 65536), expected);
        for (const [code, byte] of expected.entries()) {
          const actual = call("convertFloat16ToFP8", code, source, format, saturate);
          if (actual !== byte) assert.equal(actual, byte, `${formats[source][0]} → ${formats[format][0]}, ${code}`);
        }
        call("convertFloat16BufferToFP8", dst, src, expected.length, source, format, saturate);
        assert.deepEqual(memory.slice(dst, dst + expected.length), expected);

        if (source === 5 && format === 4) {
          // The short SIMD tail and the scalar implementation both convert
          // one lane at a time. Forward overlap can therefore change a load.
          const count = 13;
          const origin = 16;
          const region = new Uint8Array(64);
          for (let i = 0; i < region.length; ++i) region[i] = (i * 197 + 31) & 255;
          for (const delta of [-7, 0, 1, 7, 13]) {
            memory.set(region, dst);
            const want = region.slice();
            const view = new DataView(want.buffer);
            for (let i = 0; i < count; ++i) {
              want[origin + delta + i] = expected[view.getUint16(origin + 2 * i, true)];
            }
            call("convertFloat16BufferToFP8", dst + origin + delta, dst + origin, count, source, format, saturate);
            assert.deepEqual(memory.slice(dst, dst + region.length), want);
          }

          const end = memory.length;
          memory.fill(0xa5, dst, dst + 8);
          memory.set(memory.subarray(src, src + 8), end - 8);
          assert.throws(() => call("convertFloat16BufferToFP8", dst, end - 8, 8, source, format, saturate),
            WebAssembly.RuntimeError);
          assert.deepEqual(memory.slice(dst, dst + 4), expected.slice(0, 4));
          assert.deepEqual(memory.slice(dst + 4, dst + 8), Uint8Array.of(0xa5, 0xa5, 0xa5, 0xa5));
          assert.throws(() => call("convertFloat16BufferToFP8", end - 4, src, 8, source, format, saturate),
            WebAssembly.RuntimeError);
          assert.deepEqual(memory.slice(end - 4), expected.slice(0, 4));
        }

        // A short final group must neither overread nor overwrite an exact span.
        for (let count = 0; count < 33; ++count) {
          const first = 0x7bf8;
          const sourceEnd = memory.length - 2 * count;
          const destEnd = memory.length - count;
          const tail = expected.subarray(first, first + count);
          memory.set(memory.subarray(src + 2 * first, src + 2 * (first + count)), sourceEnd);
          memory[dst + count] = 0xa5;
          call("convertFloat16BufferToFP8", dst, sourceEnd, count, source, format, saturate);
          assert.deepEqual(memory.slice(dst, dst + count), tail);
          exact(memory[dst + count], 0xa5);
          memory[destEnd - 1] = 0xa5;
          call("convertFloat16BufferToFP8", destEnd, src + 2 * first, count, source, format, saturate);
          assert.deepEqual(memory.slice(destEnd), tail);
          exact(memory[destEnd - 1], 0xa5);
        }
      }
    }
  }
}

function checkMixedNarrowing(call, data, memory, src, dst, id, width, max, spec, record) {
  const signBit = 1 << (width - 1);
  const magnitudes = Array.from({ length: max + 1 }, (_, code) => referenceDecode(code, spec));
  magnitudes.push(2 * magnitudes[max] - magnitudes[max - 1]);
  // Cross every binary32 exponent with two signs and eight distinct
  // significands, mixing classifications within each SIMD group. The
  // final element also exercises the ordered scalar remainder.
  const fractions = [0, 1, 0x10000, 0x234567, 0x3fffff, 0x400000, 0x600000, 0x7fffff];
  const count = 4097;
  const input = Array.from({ length: count }, (_, i) => {
    const exponent = (i * 73) & 255;
    const sign = ((i >> 8) ^ i) & 1;
    const fraction = fractions[(i >> 9) & 7];
    return ((sign << 31) | (exponent << 23) | fraction) >>> 0;
  });
  input[count - 1] = 0xff800123;
  input.forEach((bits, i) => data.setUint32(src + 4 * i, bits, true));
  const kind = spec[4];
  for (const saturate of [false, true]) {
    const overflow = kind === "finite" || saturate && (id === 3 || id === 4) ? max : max + 1;
    const codes = input.map(bits =>
      referenceEncode(fromBits(bits), magnitudes, max, overflow, expectedNaN(bits, id), signBit));
    const expected = pack(codes, width);
    memory[dst + expected.length] = 0xa5;
    call("encodeFloats", dst, src, count, id, saturate);
    assert.deepEqual(memory.slice(dst, dst + expected.length), expected,
      `${spec[0]} mixed binary32 inputs with saturate=${saturate}`);
    exact(memory[dst + expected.length], 0xa5);
    record?.("encodeFloats", [count, id, +saturate], memory.subarray(src, src + 4 * count), expected);
  }
}

function pack(codes, width) {
  const out = new Uint8Array(Math.ceil(codes.length * width / 8));
  for (const [i, code] of codes.entries()) {
    const bit = i * width;
    out[bit >> 3] |= code << (bit & 7);
    if ((bit & 7) + width > 8) out[(bit >> 3) + 1] |= code >>> (8 - (bit & 7));
  }
  return out;
}

function checkONNXPacking(call, data, memory, src, dst, record) {
  // ONNX FLOAT4E2M1, FLOAT6E2M3 and FLOAT6E3M2 raw_data payloads.
  // Keep the bytes literal so this check does not share the pack oracle.
  const fixtures = [
    [0, [0.5, -0, 6, -6, -0.5, 1, -1.5, 4], [0x81, 0xf7, 0x29, 0x6b], [0x81, 0xf7, 0x09]],
    [1, [0.125, -0, 7.5, -7.5, -0.125, 1, -1.5, 4], [0x01, 0xf8, 0xfd, 0x21, 0xc2, 0x62],
      [0x01, 0xf8, 0xfd, 0x21]],
    [2, [0.0625, -0, 28, -28, -0.0625, 0.25, -0.375, 16], [0x01, 0xf8, 0xfd, 0x21, 0x61, 0x72],
      [0x01, 0xf8, 0xfd, 0x21]],
  ];
  for (const [format, values, full, tail] of fixtures) {
    // Four complete groups exercise the vector path. Five trailing elements
    // cross a byte boundary and leave unused high bits in the last byte.
    const elements = [...values, ...values, ...values, ...values, ...values.slice(0, 5)];
    const packed = Uint8Array.from([...full, ...full, ...full, ...full, ...tail]);
    const count = elements.length;
    elements.forEach((value, i) => data.setFloat32(src + 4 * i, value, true));
    const widened = memory.slice(src, src + 4 * count);
    memory.fill(0xa5, dst - 1, dst + packed.length + 1);
    call("encodeFloats", dst, src, count, format, true);
    assert.deepEqual(memory.slice(dst, dst + packed.length), packed, `ONNX format ${format} payload`);
    exact(memory[dst - 1], 0xa5);
    exact(memory[dst + packed.length], 0xa5);
    record?.("encodeFloats", [count, format, 1], widened, packed);

    memory.set(packed, src);
    memory.fill(0xa5, dst - 1, dst + widened.length + 1);
    call("decodeFloats", dst, src, count, format);
    assert.deepEqual(memory.slice(dst, dst + widened.length), widened, `ONNX format ${format} decoded bits`);
    exact(memory[dst - 1], 0xa5);
    exact(memory[dst + widened.length], 0xa5);
    record?.("decodeFloats", [count, format], packed, widened);
  }
}

function dotReference(a, b, precision) {
  const cast = precision === 32 ? Math.fround : Number;
  const stride = precision === 32 ? 4 : 2;
  const lanes = Array(stride).fill(0);
  let i = 0;
  for (; i + stride <= a.length; i += stride)
    for (let j = 0; j < stride; ++j) lanes[j] = cast(lanes[j] + cast(a[i + j] * b[i + j]));
  let total = cast(lanes[0] + lanes[1]);
  if (stride === 4) total = cast(total + cast(lanes[2] + lanes[3]));
  for (; i < a.length; ++i) total = cast(total + cast(a[i] * b[i]));
  return total;
}

function checkFloatArithmetic(api, data, src, second, dst, precision) {
  const width = precision / 8;
  const lanes = 16 / width;
  const set = (address, value) => data["setFloat" + precision](address, value, true);
  const get = address => data["getFloat" + precision](address, true);
  const populate = (a, b) => {
    a.forEach((value, i) => set(src + width * i, value));
    b.forEach((value, i) => set(second + width * i, value));
  };
  const dot = api["dotF" + precision];
  const mantissa = precision === 32 ? 23 : 52;
  const epsilon = 2 ** -mantissa;
  const least = 2 ** (precision === 32 ? -149 : -1074);
  const minNormal = least * 2 ** mantissa;
  const topBinade = 2 ** (precision === 32 ? 127 : 1023);
  const maxFinite = topBinade * (2 - epsilon);
  const overflowHalfGap = topBinade * (epsilon / 2);

  // Two products land in the same accumulator. The second rounds to one
  // before addition. A fused multiply-add would retain the residual.
  const a = new Array(2 * lanes).fill(0);
  const b = a.slice();
  a[0] = -1;
  b[0] = 1;
  a[lanes] = 1 + epsilon;
  b[lanes] = 1 - epsilon;
  populate(a, b);
  exact(dot(src, second, a.length), 0);
  exact(dot(src, second, lanes + 1), 0);

  // Independent lanes survive cancellation in the first lane. A sequential
  // reduction would round the intervening one away.
  a[0] = 2 ** (mantissa + 2);
  a[1] = 1;
  a[lanes] = -a[0];
  b[1] = b[lanes] = 1;
  populate(a, b);
  exact(dot(src, second, a.length), 1);

  // The same cases reach both a full vector and the scalar remainder.
  const check = (method, cases) => {
    for (const [left, right, expected] of cases) {
      const count = lanes + 1;
      populate(new Array(count).fill(left), new Array(count).fill(right));
      api[method + "F" + precision](dst, src, second, count);
      for (let i = 0; i < count; ++i) exact(get(dst + width * i), expected);
    }
  };
  check("add", [[1, epsilon / 2, 1], [1 + epsilon, epsilon / 2, 1 + 2 * epsilon],
    [-0, -0, -0], [-0, 0, 0], [least, least, 2 * least], [Infinity, -Infinity, NaN],
    [maxFinite, overflowHalfGap / 2, maxFinite],
    [maxFinite, overflowHalfGap, Infinity],
    [-maxFinite, -overflowHalfGap, -Infinity]]);
  check("mul", [[-least, 0.5, -0], [least, 1.5, 2 * least], [-0, -1, 0], [0, Infinity, NaN],
    [minNormal, 1 - epsilon, minNormal - least],
    [minNormal, 1 - epsilon / 2, minNormal],
    [-minNormal, 1 - epsilon / 2, -minNormal]]);
}

const paths = process.argv.slice(2);
const vectorsPath = process.env.AS_SIMD_FLOAT_VECTORS;
const vectorsToWrite = [];
for (const [index, path] of paths.entries()) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const call = (method, ...args) => {
    api.__setArgumentsLength?.(args.length);
    return api[method](...args);
  };
  const base = api.__pin(api.__new(2 * 1024 * 1024, 1)) + 1;
  const src = base, dst = base + 300001, second = base + 700003;
  const data = new DataView(api.memory.buffer);
  const memory = new Uint8Array(api.memory.buffer);
  const record = vectorsPath && index === 0 ? (method, args, input, expected) => {
    vectorsToWrite.push({ method, args, input: Buffer.from(input).toString("base64"),
      expected: Buffer.from(expected).toString("base64") });
  } : undefined;
  checkExactArithmetic(api, memory, src, second, dst, record);
  checkONNXPacking(call, data, memory, src, dst, record);
  for (const [format, prefix] of [[0, [0x2a, 0x2a]], [1, [0x28, 0x82, 0x22]], [2, [0x2c, 0xc3, 0x32]],
    [3, [0xb8, 0x38, 0xb8, 0x38]],
    [4, [0xbc, 0x3c, 0xbc, 0x3c]]]) {
    const end = memory.length - 16;
    for (let i = 0; i < 4; ++i) data.setFloat32(end + 4 * i, i & 1 ? 1 : -1, true);
    memory.fill(0xa5, dst, dst + 16);
    assert.throws(() => call("encodeFloats", dst, end, 16, format, true), WebAssembly.RuntimeError);
    assert.deepEqual(Array.from(memory.subarray(dst, dst + prefix.length)), prefix);
    exact(memory[dst + prefix.length], 0xa5);
    if (format === 1 || format === 2) {
      // The original FP6 group writes two bytes before the last byte traps.
      for (let i = 0; i < 16; ++i) data.setFloat32(src + 4 * i, i & 1 ? 1 : -1, true);
      const last = memory.length - 2;
      memory.fill(0xa5, last - 1);
      assert.throws(() => call("encodeFloats", last, src, 16, format, true), WebAssembly.RuntimeError);
      assert.deepEqual(Array.from(memory.subarray(last)), prefix.slice(0, 2));
      exact(memory[last - 1], 0xa5);
    }
  }
  checkFloat16Boundaries(call, data, memory, src, dst, record);
  checkFloat64Narrowing(call, memory, src, dst, record);
  checkBF16BufferRounding(call, data, memory, src, dst, record);
  checkOFP8Boundaries(call, data, memory, src, dst, record);
  checkFP8Conversions(call, data, memory, src, dst, record);
  for (const [id, spec] of formats.entries()) {
    const [, exponentBits, fractionBits, , kind] = spec;
    const width = 1 + exponentBits + fractionBits;
    const signBit = 1 << (width - 1);
    const max = kind === "ieee" ? signBit - (1 << fractionBits) - 1 : kind === "fn" ? signBit - 2 : signBit - 1;
    exact(api.floatBits(id), width);
    const codes = Array.from({ length: 1 << width }, (_, i) => i);
    let bulk = [];
    function checkBulkEncode(saturate) {
      if (id === 5 && typeof scratch.setFloat16 === "function") {
        for (const [value, code] of bulk) {
          scratch.setFloat16(0, value);
          exact(code, scratch.getUint16(0));
        }
      }
      bulk.forEach(([value], i) => data.setFloat32(src + 4 * i, value, true));
      call("encodeFloats", dst, src, bulk.length, id, saturate);
      const expected = pack(bulk.map(([, code]) => code), width);
      assert.deepEqual(memory.slice(dst, dst + expected.length), expected, "bulk " + spec[0]);
      record?.("encodeFloats", [bulk.length, id, +saturate],
        memory.subarray(src, src + 4 * bulk.length), expected);
      bulk = [];
    }
    for (const code of codes) {
      const expected = referenceDecode(code, spec);
      exact(api.decodeFloat(code, id), expected);
      if (id === 5 && typeof scratch.getFloat16 === "function") {
        scratch.setUint16(0, code);
        exact(expected, scratch.getFloat16(0));
      }
    }

    for (let code = 0; code <= max; ++code) {
      const value = referenceDecode(code, spec);
      for (const negative of [false, true]) {
        const sign = negative ? signBit : 0;
        const signed = negative ? -value : value;
        exact(call("encodeFloat", signed, id, false), sign | code);
        bulk.push([signed, sign | code]);
        if (code === max) continue;
        const midpoint = (value + referenceDecode(code + 1, spec)) / 2;
        for (const [delta, expected] of [[-1, code], [0, code + (code & 1)], [1, code + 1]]) {
          const rounded = fromBits(toBits(midpoint) + delta);
          const input = negative ? -rounded : rounded;
          exact(call("encodeFloat", input, id, false), sign | expected);
          bulk.push([input, sign | expected]);
        }
      }
      if (bulk.length >= 2048) checkBulkEncode(false);
    }
    if (bulk.length) checkBulkEncode(false);

    const largestF32 = fromBits(0x7f7fffff);
    const smallestF32 = fromBits(1);
    for (const sat of [false, true]) {
      const maxed = kind === "finite" || (id === 3 || id === 4) && sat;
      for (const [magnitude, code] of [
        [Infinity, maxed ? max : max + 1], [largestF32, maxed ? max : max + 1], [0, 0], [smallestF32, 0],
      ]) {
        exact(call("encodeFloat", magnitude, id, sat), code);
        exact(call("encodeFloat", -magnitude, id, sat), signBit | code);
        bulk.push([magnitude, code], [-magnitude, signBit | code]);
      }
      checkBulkEncode(sat);
    }
    checkNaN(call("encodeFloat", NaN, id, false), kind, id);
    // Write the input bits directly so the JS/Wasm boundary cannot quiet the
    // signaling NaNs before the scalar and vector conversion paths see them.
    const nanBits = [0x7f800001, 0xff800001, 0x7f812345, 0xff812345,
      0x7fc00000, 0xffc00000, 0x7fffffff, 0xffffffff, 0xffbfffff];
    nanBits.forEach((bits, i) => data.setUint32(src + 4 * i, bits, true));
    const nanCodes = nanBits.map(bits => expectedNaN(bits, id));
    const encodedNaNs = pack(nanCodes, width);
    call("encodeFloats", dst, src, nanBits.length, id, true);
    assert.deepEqual(memory.slice(dst, dst + encodedNaNs.length), encodedNaNs);
    record?.("encodeFloats", [nanBits.length, id, 1], memory.subarray(src, src + 4 * nanBits.length), encodedNaNs);
    checkMixedNarrowing(call, data, memory, src, dst, id, width, max, spec, record);
    if (id === 3 || id === 4) {
      // OFP8 1.1 Appendix A gives different tie outcomes at the two limits.
      const [threshold, overflowAtTie] = id === 3 ? [464, false] : [61440, true];
      for (const sat of [false, true]) {
        for (const negative of [false, true]) {
          for (const offset of [-1, 0, 1]) {
            const magnitude = fromBits(toBits(threshold) + offset);
            const input = negative ? -magnitude : magnitude;
            const overflow = offset > 0 || offset === 0 && overflowAtTie;
            const expected = (negative ? signBit : 0) | (overflow && !sat ? max + 1 : max);
            exact(call("encodeFloat", input, id, sat), expected);
            bulk.push([input, expected]);
          }
        }
        checkBulkEncode(sat);
      }
    }
    if (id >= 5) {
      const last = referenceDecode(max, spec);
      const overflow = last + (last - referenceDecode(max - 1, spec)) / 2;
      for (const [delta, code] of [[-1, max], [0, max + 1], [1, max + 1]]) {
        const value = fromBits(toBits(overflow) + delta);
        exact(call("encodeFloat", value, id, false), code);
        bulk.push([value, code], [-value, signBit | code]);
      }
      checkBulkEncode(false);
    }

    const packed = width === 16 ? Uint8Array.from(codes.flatMap(x => [x & 255, x >>> 8])) : pack(codes, width);
    memory.set(packed, src);
    call("decodeFloats", dst, src, codes.length, id);
    const decoded = record && Buffer.alloc(4 * codes.length);
    for (const code of codes) {
      const expected = referenceDecode(code, spec);
      exact(data.getFloat32(dst + 4 * code, true), expected);
      let bits = toBits(expected);
      if (Number.isNaN(expected)) {
        const sign = code & signBit ? 0x80000000 : 0;
        const payload = kind === "fn" ? 0 : (code & ((1 << fractionBits) - 1)) << (23 - fractionBits);
        bits = (sign | 0x7fc00000 | payload) >>> 0;
      }
      exact(data.getUint32(dst + 4 * code, true), bits);
      decoded?.writeUInt32LE(bits, 4 * code);
    }
    record?.("decodeFloats", [codes.length, id], packed, decoded);
    if (width === 6 || width === 8) {
      const group = pack([1, 2, 3, 4, 5, 6, 7, 8], width);
      const shortSrc = memory.length - width / 2;
      memory.set(group.subarray(0, width / 2), shortSrc);
      memory.fill(0xa5, dst, dst + 32);
      assert.throws(() => call("decodeFloats", dst, shortSrc, 8, id), WebAssembly.RuntimeError);
      for (let lane = 0; lane < 4; ++lane)
        exact(data.getFloat32(dst + 4 * lane, true), referenceDecode(lane + 1, spec));
      exact(memory[dst + 16], 0xa5);

      const shortDst = memory.length - 16;
      memory.set(group, src);
      assert.throws(() => call("decodeFloats", shortDst, src, 8, id), WebAssembly.RuntimeError);
      for (let lane = 0; lane < 4; ++lane)
        exact(data.getFloat32(shortDst + 4 * lane, true), referenceDecode(lane + 1, spec));

      // Put the only product in the upper half of an eight-code group.
      // Cross every code with every other code, including zero × infinity.
      const groups = codes.map(code => pack([0, 0, 0, 0, code, 0, 0, 0], width));
      const values = codes.map(code => referenceDecode(code, spec));
      for (const a of codes) {
        memory.set(groups[a], src);
        for (const b of codes) {
          memory.set(groups[b], second);
          const product = Math.fround(values[a] * values[b]);
          exact(api.dotPacked(src, second, 8, id), product === 0 ? 0 : product);
        }
      }
    }

    if (id !== 0) {
      // Exercise the widening used by dotPacked on every code, including
      // infinities, NaNs, and the subnormal-to-normal boundary.
      const one = BigInt(call("encodeFloat", 1, id, false));
      const laneWidth = BigInt(width);
      const ones = one | one << laneWidth | one << (2n * laneWidth) | one << (3n * laneWidth);
      data.setBigUint64(second, ones, true);
      data.setBigUint64(second + width / 2, ones, true);
      for (const count of id < 5 ? [4, 8] : [4]) for (const code of codes) {
        const end = memory.length - count * width / 8;
        memory.fill(0, end);
        const bit = (code & (count - 1)) * width;
        const byte = end + (bit >> 3);
        memory[byte] = (code << (bit & 7)) & 255;
        if ((bit & 7) + width > 8) memory[byte + 1] = code >> (8 - (bit & 7));
        const value = referenceDecode(code, spec);
        exact(api.dotPacked(end, second, count, id), value === 0 ? 0 : value);
      }
    }

    for (let count = 0; count < 38; ++count) {
      const handful = Array.from({ length: count }, (_, i) => (i * 173 + count * 13) % (max + 1) |
        ((i & 1) ? signBit : 0));
      const other = handful.map((_, i) => handful[count - 1 - i]);
      const a = handful.map(code => referenceDecode(code, spec));
      const b = other.map(code => referenceDecode(code, spec));
      const bytes = values => width === 16 ? Uint8Array.from(values.flatMap(code => [code & 255, code >>> 8])) :
        pack(values, width);
      a.forEach((value, i) => data.setFloat32(src + 4 * i, value, true));
      memory.fill(0xa5, dst, dst + 256);
      const encoded = bytes(handful);
      const end = memory.length - encoded.length;
      call("encodeFloats", end, src, count, id, false);
      assert.deepEqual(memory.slice(end), encoded);
      call("decodeFloats", dst, end, count, id);
      a.forEach((value, i) => exact(data.getFloat32(dst + 4 * i, true), value));
      exact(memory[dst + count * 4], 0xa5);
      memory.set(bytes(other), second);
      const reference = id === 0 ? Math.fround(a.reduce((sum, value, i) => sum + value * b[i], 0)) : dotReference(a, b, 32);
      exact(call("dotPacked", end, second, count, id), reference);
    }
  }

  for (const precision of [32, 64]) {
    checkFloatArithmetic(api, data, src, second, dst, precision);
    const stride = precision / 8;
    const cast = precision === 32 ? Math.fround : Number;
    const special = [0, -0, Infinity, -Infinity, NaN, 3.3, -4.7, 1e-39, 7.3e30];
    const set = (address, value) => data["setFloat" + precision](address, value, true);
    const get = address => data["getFloat" + precision](address, true);
    for (let count = 0; count < 38; ++count) {
      const a = Array.from({ length: count }, (_, i) => cast(count % 2 ? special[i % special.length] : i * 0.17 + 0.13));
      const b = Array.from({ length: count }, (_, i) => cast(count % 2 ? special[(i + 4) % special.length] : -i * 0.19));
      a.forEach((value, i) => set(src + stride * i, value));
      b.forEach((value, i) => set(second + stride * i, value));
      exact(api["dotF" + precision](src, second, count), dotReference(a, b, precision));
      for (const method of ["add", "mul"]) {
        api[method + "F" + precision](dst, src, second, count);
        for (let i = 0; i < count; ++i)
          exact(get(dst + stride * i), cast(method === "add" ? a[i] + b[i] : a[i] * b[i]));
      }
    }
  }
  for (let left = 0; left < 16; ++left) for (let right = 0; right < 16; ++right) {
    const expected = referenceDecode(left, formats[0]) * referenceDecode(right, formats[0]);
    // Exercise both nibble positions in each four-byte word.
    for (const lane of [0, 5, 10, 15, 16, 21, 26, 31]) {
      memory.fill(0, src, src + 16);
      memory.fill(0, second, second + 16);
      memory[src + (lane >> 1)] = left << (4 * (lane & 1));
      memory[second + (lane >> 1)] = right << (4 * (lane & 1));
      exact(api.dotFP4(src, second, 32), expected === 0 ? 0 : expected);
    }
  }
  for (let count = 1; count < 35; ++count) {
    const end = memory.length - Math.ceil(count / 2);
    memory.fill(0xff, end);
    memory.fill(0x77, second, second + Math.ceil(count / 2));
    exact(api.dotFP4(end, second, count), -36 * count);
    assert.throws(() => api.dotFP4(end + 1, second, count), WebAssembly.RuntimeError);
  }
  const longCount = 16_777_247;
  const bytes = Math.ceil(longCount / 2);
  const a = api.memory.grow(Math.ceil(2 * bytes / 65536)) * 65536;
  const longInput = new Uint8Array(api.memory.buffer, a, 2 * bytes);
  longInput.fill(0x77);
  exact(api.dotFP4(a, a + bytes, longCount), Math.fround(longCount * 36));
  longInput.fill(0xff, bytes);
  exact(api.dotFP4(a, a + bytes, longCount), Math.fround(-longCount * 36));
  // Cancel two sums with magnitudes above the FP32 exact-integer range.
  // Include a quarter in one of the full chunks and a half in the tail.
  // Rounding the chunk or intermediate total to FP32 would lose the quarter.
  const chunkElements = (longCount - 31) / 2;
  const midpoint = bytes + chunkElements / 2;
  longInput.fill(0x77, bytes, midpoint);
  longInput.fill(0x00, bytes + chunkElements);
  longInput[0] = longInput[chunkElements / 2] = 0x71;
  longInput[bytes] = 0x71;
  longInput[midpoint] = 0xf0;
  longInput[chunkElements] = 0x12;
  longInput[bytes + chunkElements] = 0x01;
  exact(api.dotFP4(a, a + bytes, longCount), 0.75);
  console.log(path + " matched all encodings, FP32 and FP64 rounding boundaries, all 16-bit inputs to FP8, bit-packed tails, and ordered FP32/FP64 arithmetic.");
}
if (vectorsPath && paths.length) writeFileSync(vectorsPath, JSON.stringify(vectorsToWrite));

function checkNaN(code, kind, id) {
  if (kind === "finite") exact(code, 0);
  else assert.ok(Number.isNaN(referenceDecode(code, formats[id])));
}
