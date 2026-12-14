import assert from "node:assert/strict";

// Model each finite value as a signed integer times a power of two.
// No floating-point arithmetic participates in the expected result.
function oracle(exponentBits, fractionBits) {
  const fractionWidth = BigInt(fractionBits);
  const fractionMask = (1n << fractionWidth) - 1n;
  const maxExponentField = (1 << exponentBits) - 1;
  const bias = maxExponentField >> 1;
  const minimumExponent = 1 - bias;
  const maximumExponent = bias;
  const signBit = 1n << BigInt(exponentBits + fractionBits);
  const infinity = BigInt(maxExponentField) << fractionWidth;
  const nan = infinity | (1n << (fractionWidth - 1n));

  function unpack(bits) {
    const negative = (bits & signBit) !== 0n;
    const field = Number((bits & (signBit - 1n)) >> fractionWidth);
    const fraction = bits & fractionMask;
    const significand = field === 0 ? fraction : fraction + fractionMask + 1n;
    return { negative, significand, exponent: Math.max(1, field) - bias - fractionBits,
      infinite: field === maxExponentField && fraction === 0n,
      nan: field === maxExponentField && fraction !== 0n };
  }

  function round(magnitude, exponent, negative) {
    const sign = negative ? signBit : 0n;
    if (magnitude === 0n) return sign;
    const top = magnitude.toString(2).length - 1 + exponent;
    const unit = Math.max(top, minimumExponent) - fractionBits;
    const shift = BigInt(unit - exponent);
    let rounded = magnitude >> shift;
    if (shift > 0n) {
      const remainder = magnitude - (rounded << shift);
      const half = 1n << (shift - 1n);
      if (remainder > half || (remainder === half && (rounded & 1n))) ++rounded;
    }
    let outExponent = unit + fractionBits;
    if (rounded > 2n * fractionMask + 1n) {
      rounded >>= 1n;
      ++outExponent;
    }
    if (outExponent > maximumExponent) return sign | infinity;
    const field = rounded > fractionMask ? BigInt(outExponent + bias) << fractionWidth : 0n;
    return sign | field | (rounded & fractionMask);
  }

  function add(left, right) {
    const a = unpack(left), b = unpack(right);
    if (a.nan || b.nan) return nan;
    if (a.infinite && b.infinite && a.negative !== b.negative) return nan;
    if (a.infinite) return left;
    if (b.infinite) return right;
    const exponent = Math.min(a.exponent, b.exponent);
    const x = a.significand << BigInt(a.exponent - exponent);
    const y = b.significand << BigInt(b.exponent - exponent);
    const sum = (a.negative ? -x : x) + (b.negative ? -y : y);
    const negative = sum < 0n || (sum === 0n && a.negative && b.negative);
    return round(sum < 0n ? -sum : sum, exponent, negative);
  }

  function mul(left, right) {
    const a = unpack(left), b = unpack(right);
    const negative = a.negative !== b.negative;
    if (a.nan || b.nan) return nan;
    if (a.infinite || b.infinite) {
      if (a.significand === 0n || b.significand === 0n) return nan;
      return infinity | (negative ? signBit : 0n);
    }
    return round(a.significand * b.significand, a.exponent + b.exponent, negative);
  }

  const isNonCanonicalNaN = bits => unpack(bits).nan && (bits & (signBit - 1n)) !== nan;

  function acceptsNaN(actual, hasNonCanonicalNaN) {
    const magnitude = actual & (signBit - 1n);
    return hasNonCanonicalNaN ? magnitude >= nan : magnitude === nan;
  }

  return { add, mul, nan, isNonCanonicalNaN, acceptsNaN };
}

function operands(exponentBits, fractionBits) {
  const fractionWidth = BigInt(fractionBits);
  const binade = 1n << fractionWidth;
  const exponentMask = (1n << BigInt(exponentBits)) - 1n;
  const sign = (exponentMask + 1n) * binade;
  const infinity = exponentMask * binade;
  const one = (exponentMask >> 1n) * binade;
  const positive = [0n, 1n, binade - 1n, binade, one - 1n, one, one + 1n,
    infinity - 1n, infinity, infinity + 1n, infinity + (binade >> 1n)];
  const boundaries = [...positive, ...positive.map(bits => sign | bits)];
  const pairs = boundaries.flatMap(a => boundaries.map(b => [a, b]));

  let random = 0xf92fb823d1eb0741n;
  const next = () => {
    random = BigInt.asUintN(64, random * 6364136223846793005n + 1442695040888963407n);
    return random ^ (random >> 23n);
  };
  for (let i = 0; i < 2048; ++i) {
    const bits = next() & (2n * sign - 1n);
    const other = next() & (2n * sign - 1n);
    pairs.push([bits, other]);
    // Adjacent values with opposite signs exercise cancellation and the
    // least significant bit in a wide range of binades.
    pairs.push([bits, (bits ^ sign) ^ 1n]);
  }
  pairs.push([sign | 1n, one - binade]); // Negative half of the least subnormal, in the scalar tail.
  return pairs;
}

function dotBits(pairs, laneCount, { add, mul }) {
  const lanes = Array(laneCount).fill(0n);
  const end = pairs.length - pairs.length % laneCount;
  for (let i = 0; i < end; ++i) {
    const [a, b] = pairs[i];
    const lane = i % laneCount;
    lanes[lane] = add(lanes[lane], mul(a, b));
  }
  let sum = add(lanes[0], lanes[1]);
  if (laneCount === 4) sum = add(sum, add(lanes[2], lanes[3]));
  for (let i = end; i < pairs.length; ++i) sum = add(sum, mul(...pairs[i]));
  return sum;
}

function dotCases(pairs, laneCount, exponentBits, fractionBits) {
  const binade = 1n << BigInt(fractionBits);
  const bias = (1n << BigInt(exponentBits - 1)) - 1n;
  const one = bias * binade;
  const infinity = (2n * bias + 1n) * binade;
  const sign = infinity + binade;
  const cases = [[]];
  // Put raw signaling NaNs, canonical NaNs, and invalid products in every
  // position of two vectors and each possible remainder.
  for (let count = 1; count < 3 * laneCount; ++count) {
    cases.push(Array(count).fill([sign | 1n, one - binade]));
    for (let lane = 0; lane < count; ++lane) {
      for (const pair of [[sign | infinity | 1n, one], [infinity | (binade >> 1n), one], [0n, infinity]]) {
        const values = Array(count).fill([one, one]);
        values[lane] = pair;
        cases.push(values);
      }
    }
  }
  for (let i = 0; i + 4 * laneCount < pairs.length; i += 4 * laneCount) {
    const span = pairs.slice(i, i + 3 * laneCount + (i / (4 * laneCount)) % laneCount);
    cases.push(span);
    // Rebase the same varied signs and significands near one to get longer
    // finite reductions whose low bits depend on the accumulation order.
    cases.push(span.map(pair => pair.map(bits => (bits & (sign | (binade - 1n))) | one)));
  }
  return cases;
}

export function checkExactArithmetic(api, memory, a, b, dst, record) {
  const data = new DataView(memory.buffer);
  for (const [precision, exponentBits, fractionBits] of [[32, 8, 23], [64, 11, 52]]) {
    const width = precision / 8;
    const write = precision === 32 ?
      (ptr, bits) => data.setUint32(ptr, Number(bits), true) :
      (ptr, bits) => data.setBigUint64(ptr, bits, true);
    const read = precision === 32 ?
      ptr => BigInt(data.getUint32(ptr, true)) : ptr => data.getBigUint64(ptr, true);
    const model = oracle(exponentBits, fractionBits);
    const pairs = operands(exponentBits, fractionBits);
    const size = pairs.length * width;
    pairs.forEach(([left, right], i) => {
      write(a + i * width, left);
      write(b + i * width, right);
    });
    const inputs = Buffer.concat([memory.subarray(a, a + size), memory.subarray(b, b + size)]);
    for (const op of ["add", "mul"]) {
      const method = op + "F" + precision;
      api[method](dst, a, b, pairs.length);
      const expected = pairs.map(([left, right]) => model[op](left, right));
      expected.forEach((bits, i) => {
        const actual = read(dst + i * width);
        if (bits === model.nan) {
          const [left, right] = pairs[i];
          const hasPayload = model.isNonCanonicalNaN(left) || model.isNonCanonicalNaN(right);
          assert.ok(model.acceptsNaN(actual, hasPayload), method + " arithmetic NaN at lane " + i);
        } else assert.equal(actual, bits, method + " at lane " + i);
      });
      if (record) {
        expected.forEach((bits, i) => write(dst + i * width, bits));
        record(method, [pairs.length], inputs, memory.subarray(dst, dst + size));
      }
    }
    const method = "checkDotF" + precision;
    const laneCount = 16 / width;
    for (const [i, terms] of dotCases(pairs, laneCount, exponentBits, fractionBits).entries()) {
      const bytes = terms.length * width;
      terms.forEach(([left, right], lane) => {
        write(a + lane * width, left);
        write(b + lane * width, right);
      });
      api[method](dst, a, b, terms.length);
      const actual = read(dst);
      const expected = dotBits(terms, laneCount, model);
      if (expected === model.nan) {
        const hasPayload = terms.some(pair => pair.some(model.isNonCanonicalNaN));
        assert.ok(model.acceptsNaN(actual, hasPayload), method + " arithmetic NaN in case " + i);
      } else assert.equal(actual, expected, method + " case " + i);
      if (record) {
        write(dst, expected);
        const inputs = Buffer.concat([memory.subarray(a, a + bytes), memory.subarray(b, b + bytes)]);
        record(method, [terms.length], inputs, memory.subarray(dst, dst + width));
      }
    }
  }
}
