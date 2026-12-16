import b from "assemblyscript/binaryen";
import { binary, constant, local } from "./byte-loop.js";
import { simdTarget } from "./target.js";

const slots = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };

export type FloatSignSchedule = "simd" | "gp" | "mixed" | "gp-popcnt" | "gp-extract" | "gp8";

export function floatSignSchedule(speedBuild: boolean): FloatSignSchedule | undefined {
  if (!speedBuild) return;
  const setting = process.env["AS_SIMD_FLOAT_SIGN"];
  if (setting === "simd" || setting === "gp" || setting === "mixed" ||
      setting === "gp-popcnt" || setting === "gp-extract" || setting === "gp8") return setting;
  if (setting !== undefined || simdTarget() !== "arm64") return;
  const engine = process.env["AS_SIMD_ENGINE"];
  return engine === "wago" ? "simd" : engine === "v8" || engine === "jsc" ? "gp" : undefined;
}

function as<T extends b.ExpressionInfo>(expr: number, id: number): T | undefined {
  return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) as T : undefined;
}

const vectorLocal = (expr: number) => {
  const read = as<b.LocalGetInfo>(expr, b.LocalGetId);
  return read?.type === b.v128 ? read.index : undefined;
};

type Input = { cursor: number; offset: number; align: number; capture?: number };

/** Stage independent float multiplies and reduce raw sign counts without
 * changing the floating-point add chain or the order of its operands. */
export function scheduleFloatSigns(m: b.Module, func: number, body: readonly number[], counter: number,
  saved: number, label: string, schedule: FloatSignSchedule): number {
  if (body.length < 3 || body.length > 6 || !m.hasMemory() || m.getMemoryInfo().shared ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes | b.Features.SharedEverything)) return 0;

  const inputs: Input[] = [];
  const captures = new Map<number, Input>();
  const width = schedule === "gp8" ? 8 : 4;
  const bytes = width * 16;
  function load(expr: number, capture?: number): Input | undefined {
    const value = as<b.LoadInfo>(expr, b.LoadId);
    if (!value || value.type !== b.v128 || value.bytes !== 16 || value.isAtomic ||
        (value.offset >>> 0) > 0xffffffff - bytes || (capture !== undefined && captures.has(capture))) return;
    const cursor = local(value.ptr);
    if (cursor === undefined) return;
    const offset = value.offset >>> 0;
    if (capture === undefined) {
      const previous = inputs.find(input => input.cursor === cursor && input.offset === offset && input.align === value.align);
      if (previous) return previous;
    }
    const input = { cursor, offset, align: value.align, capture };
    if (capture !== undefined) captures.set(capture, input);
    inputs.push(input);
    return input;
  }
  function operand(expr: number): Input | undefined {
    const read = vectorLocal(expr);
    if (read !== undefined) return captures.get(read);
    const tee = as<b.LocalSetInfo>(expr, b.LocalSetId);
    if (tee) return tee.isTee ? load(tee.value, tee.index) : undefined;
    return load(expr);
  }

  let index = 0;
  while (index < 2) {
    const capture = as<b.LocalSetInfo>(body[index], b.LocalSetId);
    if (!capture || capture.isTee || !as<b.LoadInfo>(capture.value, b.LoadId)) break;
    if (!load(capture.value, capture.index)) return 0;
    index++;
  }
  const update = as<b.LocalSetInfo>(body[index++], b.LocalSetId);
  const add = update && as<b.BinaryInfo>(update.value, b.BinaryId);
  if (!update || update.isTee || !add || (add.op !== b.AddVecF32x4 && add.op !== b.AddVecF64x2)) return 0;
  const wide = add.op === b.AddVecF64x2;
  const accLeft = vectorLocal(add.left) === update.index;
  if (!accLeft && vectorLocal(add.right) !== update.index) return 0;
  const product = binary(accLeft ? add.right : add.left, wide ? b.MulVecF64x2 : b.MulVecF32x4);
  if (!product) return 0;
  const left = operand(product.left), right = operand(product.right);
  if (!left || !right) return 0;

  const count = as<b.LocalSetInfo>(body[index++], b.LocalSetId);
  const increment = count && binary(count.value, b.AddInt32);
  if (!count || count.isTee || !increment) return 0;
  const delta = local(increment.left) === count.index ? increment.right :
    local(increment.right) === count.index ? increment.left : 0;
  const pop = as<b.UnaryInfo>(delta, b.UnaryId);
  const mask = pop?.op === b.PopcntInt32 && as<b.UnaryInfo>(pop.value, b.UnaryId);
  if (!mask || mask.op !== (wide ? b.BitmaskVecI64x2 : b.BitmaskVecI32x4)) return 0;
  const signs = operand(mask.value);
  if (!signs || inputs.length > 2) return 0;

  const cursors = new Map<number, number>();
  for (const { cursor, offset } of inputs) cursors.set(cursor, Math.max(cursors.get(cursor) ?? 0, offset));
  const changed = [...cursors.keys(), ...captures.keys(), update.index, count.index, counter, saved];
  if (new Set(changed).size !== changed.length || body.length - index !== cursors.size) return 0;
  const advanced = new Set<number>();
  for (const expr of body.slice(index)) {
    const step = as<b.LocalSetInfo>(expr, b.LocalSetId);
    const next = step && binary(step.value, b.AddInt32);
    if (!step || step.isTee || advanced.has(step.index) || !cursors.has(step.index) ||
        !next || local(next.left) !== step.index || !constant(next.right, 16)) return 0;
    advanced.add(step.index);
  }

  const alloc = (type: number) => slots._BinaryenFunctionAddVar(func, type);
  const i32 = (index: number) => m.local.get(index, b.i32);
  const vec = (index: number) => m.local.get(index, b.v128);
  const word = (index: number) => m.local.get(index, b.i64);
  const scratch = new Map(inputs.map(input => [input, input.capture ?? alloc(b.v128)]));
  const span = alloc(b.i64), limit = alloc(b.i64);
  const countVectors = schedule === "simd" || schedule === "mixed";
  const countWords = schedule !== "simd";
  const popcount = schedule === "gp-popcnt";
  const extract = schedule === "gp-extract" && (signs === left || signs === right);
  const vectorBanks = countVectors ? [alloc(b.v128), alloc(b.v128)] : [];
  const wordBanks = countWords ? [alloc(b.i64), alloc(b.i64)] : [];
  const fp = wide ? m.f64x2 : m.f32x4;
  const additions: number[] = [];
  const staged = Array.from({ length: width }, (_, i) => {
    const offset = i * 16;
    const gpCount = countWords && (!countVectors || i % 2 === 1);
    // When the polarity plane is independent, GP iterations can avoid
    // loading it into a vector register. Preserve a live final capture.
    const loadSigns = !gpCount || signs === left || signs === right || i === width - 1 && signs.capture !== undefined;
    const loads = inputs.filter(input => input !== signs || loadSigns);
    const chunk = loads.map(input => m.local.set(scratch.get(input)!,
      m.v128.load(input.offset + offset, input.align, i32(input.cursor))));
    const value = alloc(b.v128);
    chunk.push(m.local.set(value, fp.mul(vec(scratch.get(left)!), vec(scratch.get(right)!))));
    const acc = vec(update.index);
    additions.push(m.local.set(update.index, accLeft ? fp.add(acc, vec(value)) : fp.add(vec(value), acc)));

    if (gpCount) {
      const laneWord = (half: number) => extract ? m.i64x2.extract_lane(vec(scratch.get(signs)!), half / 8) :
        m.i64.load(signs.offset + offset + half, Math.min(signs.align, 8), i32(signs.cursor));
      const bits = (half: number) => {
        const top = m.i64.shr_u(laneWord(half), m.i64.const(wide ? 63 : 31));
        return wide ? top : m.i64.and(top, m.i64.const(0x0000000100000001n));
      };
      // Move the second pair beside the first pair so one popcount
      // reduces all four signs. In Wasm32, a 32-bit sum holds every
      // sign in a single readable span.
      const packed = (half: number) => m.i64.and(laneWord(half),
        m.i64.const(BigInt.asIntN(64, 0x8000000080000000n)));
      const delta = popcount && !wide
        ? m.i64.popcnt(m.i64.or(packed(0), m.i64.shr_u(packed(8), m.i64.const(1))))
        : m.i64.add(bits(0), bits(8));
      const bank = wordBanks[countVectors ? i >> 1 : i % 2];
      chunk.push(m.local.set(bank, m.i64.add(word(bank), delta)));
    } else {
      const vector = vec(scratch.get(signs)!);
      const bank = vectorBanks[countWords ? i >> 1 : i % 2];
      const flags = wide ? m.i64x2.shr_u(vector, m.i32.const(63)) : m.i32x4.shr_u(vector, m.i32.const(31));
      chunk.push(m.local.set(bank, wide ? m.i64x2.add(vec(bank), flags) : m.i32x4.add(vec(bank), flags)));
    }
    return chunk;
  }).flat();
  const enough = () => m.i32.ge_u(i32(counter), m.i32.const(width));
  const inBounds = [...cursors].map(([cursor, offset]) => m.i64.le_u(
    m.i64.add(m.i64.extend_u(i32(cursor)), m.i64.add(word(span), m.i64.const(BigInt(offset)))), word(limit),
  )).reduce((a, c) => m.i32.and(a, c));
  const advances = [...cursors.keys()].map(cursor => m.local.set(cursor, m.i32.add(i32(cursor), m.i32.const(bytes))));
  const totals = wordBanks.flatMap(bank => wide || popcount ? [m.i32.wrap(word(bank))] :
    [m.i32.wrap(word(bank)), m.i32.wrap(m.i64.shr_u(word(bank), m.i64.const(32)))]);
  if (countVectors) {
    const sum = alloc(b.v128);
    const [a, c] = vectorBanks;
    const add = wide ? m.i64x2.add(vec(a), vec(c)) : m.i32x4.add(vec(a), vec(c));
    const combined = (lane: number) => lane ? vec(sum) : m.local.tee(sum, add, b.v128);
    for (let i = 0; i < (wide ? 2 : 4); i++)
      totals.push(wide ? m.i32.wrap(m.i64x2.extract_lane(combined(i), i)) :
        m.i32x4.extract_lane(combined(i), i));
  }

  return m.if(enough(), m.block(null, [
    m.local.set(span, m.i64.shl(m.i64.extend_u(i32(counter)), m.i64.const(4))),
    m.local.set(limit, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
    m.if(inBounds, m.block(null, [
      ...vectorBanks.map(bank => m.local.set(bank, m.v128.const(new Uint8Array(16)))),
      ...wordBanks.map(bank => m.local.set(bank, m.i64.const(0))),
      m.loop(label, m.block(null, [
        ...staged, ...additions, ...advances,
        m.local.set(counter, m.i32.sub(i32(counter), m.i32.const(width))),
        m.br(label, enough()),
      ])),
      m.local.set(count.index, totals.reduce((sum, term) => m.i32.add(sum, term), i32(count.index))),
    ])),
  ]));
}
