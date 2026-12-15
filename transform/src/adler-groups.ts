import b from "assemblyscript/binaryen";
import { simdTarget } from "./target.js";
import { adlerByteDotSchedule, relaxedByteDotAdd, signedByteBias } from "./dot-product.js";

const shapes = {
  vec2: [false, false],
  vec4: [false, false, false, false],
  mix2: [false, true],
  mix4: [false, true, false, false],
  gp2: [true, true],
} as const;

export function preferredAdlerNarrowSchedule(m: b.Module): "mix4" | "vec4" | undefined {
  if (process.env["AS_SIMD_ADLER_NARROW_REDUCTIONS"] === "0" || adlerByteDotSchedule(m)) return;
  const target = simdTarget();
  const engine = process.env["AS_SIMD_ENGINE"];
  if (target === "arm64" && engine === "jsc") return "mix4";
  if ((engine === "v8" || engine === "wago") && (target === "arm64" ||
      target === "x64" && process.env["AS_SIMD_ADLER_FACTOR_WEIGHTS"] !== "0")) return "vec4";
  return undefined;
}

/** Reduce 16 bytes' weighted contribution in four carry-free halfwords. */
export function packedAdlerWeight16(m: b.Module, even: number, firstPairs: number, pairs: number): number {
  const l = m.i64, k = l.const;
  // The first eight bytes have eight extra units of weight. Folding their
  // pair sums into the correction lets both halves share one multiply.
  const correction = l.add(even, l.shl(firstPairs, k(3)));
  const weighted = l.add(l.mul(correction, k(0x0001000100010001n)),
    l.mul(pairs, k(0x0007000500030001n)));
  // Each coefficient convolution is at most 34,680.
  return m.i32.wrap(l.shr_u(weighted, k(48)));
}

/** Accumulate Adler terms and optionally copy each slice with the same registers. */
export function groupAdler(
  m: b.Module,
  slot: (type: number) => number,
  label: string,
  pointer: number,
  end: number,
  sum: number,
  total: number,
  delta?: number,
): number {
  const target = simdTarget(), engine = process.env["AS_SIMD_ENGINE"];
  const narrowSchedule = preferredAdlerNarrowSchedule(m);
  const setting = process.env["AS_SIMD_ADLER_SCHEDULE"] ?? narrowSchedule ??
    (target === "arm64" && (engine === "v8" || engine === "jsc") ? "mix4" :
      target === "x64" && engine === "wago" ? "vec4" : "vec2");
  if (!Object.hasOwn(shapes, setting)) return 0;
  const shape = shapes[setting as keyof typeof shapes] as readonly boolean[];
  const width = shape.length * 16;
  const shift = Math.log2(width);
  const byteDot = width < 128 ? adlerByteDotSchedule(m) : undefined;
  const pairWeights = (process.env["AS_SIMD_ADLER_PAIR_WEIGHTS"] ??
    (narrowSchedule || (target === "arm64" && (engine === "v8" || engine === "jsc")) ? "1" : "0")) === "1";
  const gpPairWeights = (process.env["AS_SIMD_ADLER_GP_PAIR_WEIGHTS"] ??
    (target === "arm64" && engine === "v8" ? "1" : "0")) === "1";
  const narrowReductions = !byteDot && pairWeights &&
    (process.env["AS_SIMD_ADLER_NARROW_REDUCTIONS"] ?? (narrowSchedule ? "1" : "0")) === "1";
  const factorSetting = process.env["AS_SIMD_ADLER_FACTOR_WEIGHTS"];
  const factorWeights = narrowReductions && (setting === "vec4" || setting === "mix4") &&
    (factorSetting === undefined ? narrowSchedule === "vec4" && setting === "vec4" : factorSetting === "1");
  const { i32: i, i64: w, i32x4: lanes, i16x8: halves } = m;
  const c = i.const, k = w.const;
  const get = (index: number) => m.local.get(index, b.i32);
  const word = (index: number) => m.local.get(index, b.i64);
  const vec = (index: number) => m.local.get(index, b.v128);
  const init: number[] = [], body: number[] = [];
  const addInit = (type: number, zero: number) => {
    const index = slot(type);
    init.push(m.local.set(index, zero));
    return index;
  };
  const vectorZero = () => m.v128.const(Array(16).fill(0));
  const accumulator = (type: number, zero: () => number) => ({
    sum: addInit(type, zero()),
    prior: addInit(type, zero()),
    weight: addInit(type, zero()),
  });
  const vector = shape.includes(false) ? accumulator(b.v128, vectorZero) : undefined;
  const gp = shape.includes(true) ? accumulator(b.i32, () => c(0)) : undefined;
  const compactGP = !vector && target !== "x64";
  const addVector = (index: number, value: number) => m.local.set(index, lanes.add(vec(index), value));
  const addGP = (index: number, value: number) => m.local.set(index, i.add(get(index), value));
  const start = slot(b.i32);
  if (vector) body.push(addVector(vector.prior, vec(vector.sum)));
  if (gp) body.push(addGP(gp.prior, get(gp.sum)));

  const destination = delta === undefined ? undefined : () => i.add(get(pointer), get(delta));
  const coeff = (n: number, step = 1) => m.v128.const(Array.from({ length: 16 }, (_, j) =>
    j % 2 === 0 ? n - step * (j >> 1) : 0));
  const top = (value: number) => i.wrap(w.shr_u(value, k(48)));
  const ones = () => k(0x0001000100010001n);
  const mask = () => k(0x00ff00ff00ff00ffn);
  const vectorSums: number[] = [], vectorWeights: number[] = [];
  const factorPairs: (number | undefined)[] = [];
  const factorEven: number[] = [];
  const narrowWeights: number[][] = [[]];
  const gpSums: number[] = [], gpWeights: number[] = [];
  let weightBias = 0, narrowBound = 0;
  for (const [index, scalar] of shape.entries()) {
    const offset = 16 * index;
    const gap = width - offset - 16;
    if (!scalar) {
      const input = slot(b.v128);
      body.push(m.local.set(input, m.v128.load(offset, 1, get(pointer))));
      if (destination) body.push(m.v128.store(offset, 1, destination(), vec(input)));
      if (narrowReductions) {
        const pairs = slot(b.v128);
        const even = m.v128.and(vec(input), halves.splat(c(255)));
        body.push(m.local.set(pairs, halves.extadd_pairwise_i8x16_u(vec(input))));
        vectorSums.push(vec(pairs));
        if (factorWeights) {
          factorPairs[index] = pairs;
          factorEven.push(even);
          continue;
        }
        const weight = slot(b.v128);
        const oddWeights = coeff(gap + 15, 2);
        body.push(m.local.set(weight, halves.add(halves.mul(vec(pairs), oddWeights), even)));

        // The first lane has the largest coefficients. Widen a batch
        // before another slice can carry out of an unsigned halfword.
        const largest = 255 * (2 * (gap + 16) - 1);
        if (narrowBound + largest > 65535) {
          narrowWeights.push([]);
          narrowBound = 0;
        }
        narrowBound += largest;
        narrowWeights[narrowWeights.length - 1].push(vec(weight));
        continue;
      }
      const blockSum = slot(b.v128), blockWeight = slot(b.v128);
      if (byteDot) {
        const signed = slot(b.v128);
        const coefficients = Array.from({ length: 16 }, (_, i) => gap + 16 - i);
        weightBias += 128 * (gap * 16 + 136);
        body.push(
          m.local.set(signed, signedByteBias(m, vec(input))),
          m.local.set(blockSum, byteDot === "both"
            ? relaxedByteDotAdd(m, vec(signed), m.i8x16.splat(c(1)), lanes.splat(c(512)))
            : lanes.extadd_pairwise_i16x8_u(halves.extadd_pairwise_i8x16_u(vec(input)))),
          m.local.set(blockWeight, relaxedByteDotAdd(m, vec(signed), m.v128.const(coefficients), vectorZero())),
        );
      } else if (pairWeights) {
        const pairs = slot(b.v128);
        const oddWeights = coeff(gap + 15, 2);
        const evenBytes = m.v128.and(vec(input), halves.splat(c(255)));
        // For weights k and k-1, the contribution is (k-1)*(a+b)+a.
        // The pair sum is at most 510, so the signed dot can use it directly.
        body.push(
          m.local.set(pairs, halves.extadd_pairwise_i8x16_u(vec(input))),
          m.local.set(blockSum, lanes.extadd_pairwise_i16x8_u(vec(pairs))),
          m.local.set(blockWeight, lanes.add(
            lanes.dot_i16x8_s(vec(pairs), oddWeights),
            lanes.extadd_pairwise_i16x8_u(evenBytes),
          )),
        );
      } else {
        body.push(
          m.local.set(blockSum, lanes.extadd_pairwise_i16x8_u(halves.extadd_pairwise_i8x16_u(vec(input)))),
          m.local.set(blockWeight, lanes.add(
            lanes.dot_i16x8_s(halves.extend_low_i8x16_u(vec(input)), coeff(gap + 16)),
            lanes.dot_i16x8_s(halves.extend_high_i8x16_u(vec(input)), coeff(gap + 8)),
          )),
        );
      }
      vectorSums.push(vec(blockSum));
      vectorWeights.push(vec(blockWeight));
      continue;
    }
    const unpack = (at: number) => {
      const raw = slot(b.i64), even = slot(b.i64), pairs = slot(b.i64);
      body.push(m.local.set(raw, w.load(at, 1, get(pointer))));
      if (destination) body.push(w.store(at, 1, destination(), word(raw)));
      body.push(
        m.local.set(even, w.and(word(raw), mask())),
        m.local.set(pairs, w.add(word(even), w.and(w.shr_u(word(raw), k(8)), mask()))),
      );
      return { even, pairs };
    };
    const lo = unpack(offset), hi = unpack(offset + 8);
    const blockSum = slot(b.i32), blockWeight = slot(b.i32);
    // The 16 local weights sum to at most 34,680 for a full byte block.
    // Add its group offset separately so the 16-bit products never carry.
    if (gpPairWeights) {
      const pairs = slot(b.i64);
      body.push(
        m.local.set(pairs, w.add(word(lo.pairs), word(hi.pairs))),
        m.local.set(blockSum, top(w.mul(word(pairs), ones()))),
        m.local.set(blockWeight, packedAdlerWeight16(m, w.add(word(lo.even), word(hi.even)), word(lo.pairs), word(pairs))),
      );
    } else {
      body.push(
        m.local.set(blockSum, top(w.mul(w.add(word(lo.pairs), word(hi.pairs)), ones()))),
        m.local.set(blockWeight, top(w.add(
          w.mul(w.add(word(lo.even), word(hi.even)), ones()),
          w.add(w.mul(word(lo.pairs), k(0x000f000d000b0009n)),
            w.mul(word(hi.pairs), k(0x0007000500030001n))),
        ))),
      );
    }
    const weight = gap ? i.add(get(blockWeight), i.mul(get(blockSum), c(gap))) : get(blockWeight);
    if (compactGP) {
      // With every slice in GP registers, consume its terms before
      // opening the next slice to keep the live word count bounded.
      body.push(addGP(gp!.sum, get(blockSum)), addGP(gp!.weight, weight));
    } else {
      gpSums.push(get(blockSum));
      gpWeights.push(weight);
    }
  }
  const combine = (values: number[], add: (a: number, b: number) => number) =>
    values.length === 4 ? add(add(values[0], values[1]), add(values[2], values[3])) : values.reduce(add);
  const horizontal = (index: number) => i.add(
    i.add(lanes.extract_lane(vec(index), 0), lanes.extract_lane(vec(index), 1)),
    i.add(lanes.extract_lane(vec(index), 2), lanes.extract_lane(vec(index), 3)),
  );
  const sums: number[] = [get(sum)];
  const weights: number[] = [get(total), i.mul(i.sub(get(pointer), get(start)), get(sum))];
  const flush: number[] = [];
  if (vector) {
    const widen = (values: number[]) => lanes.extadd_pairwise_i16x8_u(combine(values, halves.add));
    if (factorWeights) {
      const totals = slot(b.v128);
      body.push(m.local.set(totals, combine(vectorSums, halves.add)));
      const base = halves.add(halves.mul(vec(totals), coeff(15, 2)), combine(factorEven, halves.add));
      const first = factorPairs[0]!, second = factorPairs[1], third = factorPairs[2]!;
      const firstTwo = second === undefined ? vec(first) : halves.add(vec(first), vec(second));
      // The slice offsets are 48, 32, 16 and zero. For each pair lane
      // their contribution is 16 * (2 * (p0 + p1) + p0 + p2).
      const offsets = halves.shl(halves.add(halves.shl(firstTwo, c(1)),
        halves.add(vec(first), vec(third))), c(4));
      const extadd = (value: number) => lanes.extadd_pairwise_i16x8_u(value);
      // The base is at most 31,620 and the offsets at most 48,960.
      // Omitting the GP slice at offset 32 bounds their sum by 56,355.
      const weight = second === undefined ? extadd(halves.add(base, offsets)) :
        lanes.add(extadd(base), extadd(offsets));
      body.push(addVector(vector.sum, extadd(vec(totals))), addVector(vector.weight, weight));
    } else {
      const sliceSum = narrowReductions ? widen(vectorSums) : combine(vectorSums, lanes.add);
      const sliceWeight = narrowReductions ? combine(narrowWeights.map(widen), lanes.add) : combine(vectorWeights, lanes.add);
      body.push(addVector(vector.sum, sliceSum), addVector(vector.weight, sliceWeight));
    }
    flush.push(addVector(vector.weight, lanes.shl(vec(vector.prior), c(shift))));
    sums.push(horizontal(vector.sum));
    weights.push(horizontal(vector.weight));
    if (weightBias) {
      const groups = i.shr_u(i.sub(get(pointer), get(start)), c(shift));
      weights.push(i.mul(groups, c(weightBias)));
    }
  }
  if (gp) {
    if (!compactGP)
      body.push(addGP(gp.sum, combine(gpSums, i.add)), addGP(gp.weight, combine(gpWeights, i.add)));
    sums.push(get(gp.sum));
    weights.push(i.add(get(gp.weight), i.shl(get(gp.prior), c(shift))));
  }
  const enough = () => i.ge_u(i.sub(get(end), get(pointer)), c(width));
  return m.if(i.and(i.lt_u(get(pointer), get(end)), enough()), m.block(null, [
    m.local.set(start, get(pointer)),
    ...init,
    m.loop(label, m.block(null, [
      ...body,
      m.local.set(pointer, i.add(get(pointer), c(width))),
      m.br(label, enough()),
    ])),
    ...flush,
    m.local.set(total, combine(weights, i.add)),
    m.local.set(sum, combine(sums, i.add)),
  ]));
}
