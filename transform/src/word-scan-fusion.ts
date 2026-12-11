import b from "assemblyscript/binaryen";
import { binary, constant, countedLoop, local } from "./byte-loop.js";
import { integerConstantValue } from "./swar.js";
import { simdTarget } from "./target.js";
import { ExpressionRewriter } from "./visitor.js";

const arithmetic = new Set([
  b.AddInt32, b.SubInt32, b.AndInt32, b.OrInt32, b.XorInt32,
  b.AddInt64, b.SubInt64, b.MulInt64, b.AndInt64, b.OrInt64, b.XorInt64,
  b.ShlInt64, b.ShrUInt64, b.ShrSInt64,
]);

export function wordScanSetting(speedBuild: boolean): string | undefined {
  const explicit = process.env["AS_SIMD_WORD_SCAN_FUSION"];
  if (explicit !== undefined) return explicit;
  const target = simdTarget();
  const engine = process.env["AS_SIMD_ENGINE"];
  if (!speedBuild || (target !== "arm64" && target !== "x64") ||
      (engine !== "v8" && engine !== "jsc" && engine !== "wago")) return;
  return target === "arm64" || engine === "v8" ? "pack" : "batch";
}

function as<T extends b.ExpressionInfo>(expr: number, id: number): T | undefined {
  return b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) as T : undefined;
}

function byteIndex(expr: number, index: number): boolean {
  const shift = binary(expr, b.ShlInt32);
  return !!shift && local(shift.left) === index && constant(shift.right, 4);
}

function addressBase(expr: number, index: number): number | undefined {
  const add = binary(expr, b.AddInt32);
  if (!add) return;
  if (byteIndex(add.left, index)) return local(add.right);
  if (byteIndex(add.right, index)) return local(add.left);
  return undefined;
}

function scan(init: number, expr: number) {
  const loop = countedLoop(init, expr, true);
  if (!loop) return;
  const { index, write } = loop;
  const update = as<b.LocalSetInfo>(write, b.LocalSetId);
  const add = update && binary(update.value, b.AddInt32);
  if (!update || update.isTee || !add) return;
  const accumulator = update.index;
  const delta = local(add.left) === accumulator ? add.right :
    local(add.right) === accumulator ? add.left : 0;
  if (!delta) return;

  const offsets = new Set<number>();
  const addressTemps = new Set<number>();
  const wordTemps = new Set<number>();
  let source: number | undefined;
  let counts = 0;

  function validLoad(load: b.LoadInfo): boolean {
    if (load.type !== b.i64 || load.bytes !== 8 || load.isAtomic ||
        (load.offset !== 0 && load.offset !== 8) || offsets.has(load.offset)) return false;
    const temporary = as<b.LocalSetInfo>(load.ptr, b.LocalSetId);
    const readAddress = local(load.ptr);
    const base = temporary ? addressBase(temporary.value, index) :
      readAddress === undefined ? addressBase(load.ptr, index) :
      addressTemps.has(readAddress) ? source : undefined;
    if (base === undefined || (source !== undefined && source !== base) ||
        (temporary && (!temporary.isTee || temporary.type !== b.i32))) return false;
    if (temporary) addressTemps.add(temporary.index);
    source = base;
    offsets.add(load.offset);
    return true;
  }

  function pure(value: number): boolean {
    const info = b.getExpressionInfo(value);
    switch (info.id) {
      case b.ConstId:
        return info.type === b.i32 || info.type === b.i64;
      case b.LoadId:
        return validLoad(info as b.LoadInfo);
      case b.LocalGetId:
        return info.type === b.i64 && wordTemps.has((info as b.LocalGetInfo).index);
      case b.LocalSetId: {
        const tee = info as b.LocalSetInfo;
        if (!tee.isTee || tee.type !== b.i64 || !pure(tee.value)) return false;
        wordTemps.add(tee.index);
        return true;
      }
      case b.UnaryId: {
        const unary = info as b.UnaryInfo;
        if (unary.op === b.PopcntInt64) counts++;
        else if (unary.op !== b.WrapInt64) return false;
        return pure(unary.value);
      }
      case b.BinaryId: {
        const op = info as b.BinaryInfo;
        return arithmetic.has(op.op) && pure(op.left) && pure(op.right);
      }
      default:
        return false;
    }
  }

  if (!pure(delta) || !counts || offsets.size !== 2 || source === undefined) return;
  return { ...loop, accumulator, delta, source, addressTemps };
}

type WordScan = NonNullable<ReturnType<typeof scan>>;

function packedMasks(delta: number): number[] | undefined {
  const wrap = as<b.UnaryInfo>(delta, b.UnaryId);
  if (wrap?.op !== b.WrapInt64) return;
  const sum = binary(wrap.value, b.AddInt64);
  if (!sum) return;
  const masks = [];
  for (const term of [sum.left, sum.right]) {
    const count = as<b.UnaryInfo>(term, b.UnaryId);
    if (count?.op !== b.PopcntInt64) return;
    const mask = binary(count.value, b.AndInt64);
    if (!mask || ![mask.left, mask.right].some(value =>
      integerConstantValue(value, 64) === 0x8080808080808080n)) return;
    masks.push(count.value);
  }
  return masks;
}

function adjacentScans(children: readonly number[], start: number): WordScan[] {
  const scans: WordScan[] = [];
  for (let i = start; i + 1 < children.length && scans.length < 4; i += 2) {
    const next = scan(children[i], children[i + 1]);
    const first = scans[0];
    if (!next || (first && (next.source !== first.source || next.blocks !== first.blocks))) break;
    const group = [...scans, next];
    const indices = new Set(group.map(part => part.index));
    const counters = new Set(group.map(part => part.accumulator));
    if (indices.has(next.source) || indices.has(next.blocks) || counters.size !== group.length) break;
    const controls = new Set([next.source, next.blocks, ...indices]);
    if ([...counters].some(counter => controls.has(counter)) ||
        group.some(part => [...part.addressTemps].some(temp => controls.has(temp) || counters.has(temp)))) break;
    scans.push(next);
  }
  return scans;
}

class SharedWords extends ExpressionRewriter {
  constructor(module: b.Module, private readonly address: number, private readonly words: readonly number[]) {
    super(module);
  }

  replace(expr: number): number {
    return this.visit(this.module.copyExpression(expr));
  }

  protected rewrite(expr: number): number {
    const load = as<b.LoadInfo>(expr, b.LoadId);
    if (!load) return expr;
    const m = this.module;
    const value = m.local.get(this.words[load.offset / 8], b.i64);
    const address = as<b.LocalSetInfo>(load.ptr, b.LocalSetId);
    return address ? m.block(null, [
      m.local.set(address.index, m.local.get(this.address, b.i32)), value,
    ], b.i64) : value;
  }
}

/** Share two packed loads across adjacent pure word counts. */
export class WordScanFusion extends ExpressionRewriter {
  rewrites = 0;

  constructor(module: b.Module, private readonly schedule: string) {
    super(module);
  }

  protected rewrite(expr: number): number {
    const block = as<b.BlockInfo>(expr, b.BlockId);
    if (!block || block.children.length < 4) return expr;
    const merged: number[] = [];
    for (let i = 0; i < block.children.length; i++) {
      const scans = adjacentScans(block.children, i);
      if (scans.length < 2) {
        merged.push(block.children[i]);
        continue;
      }
      merged.push(this.emit(scans));
      this.rewrites++;
      i += scans.length * 2 - 1;
    }
    return merged.length === block.children.length ? expr : this.module.block(block.name, merged, block.type);
  }

  private emit(scans: readonly WordScan[]): number {
    const m = this.module;
    const { source, index, label, blocks } = scans[0];
    const api = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };
    const slot = (type: number) => api._BinaryenFunctionAddVar(this.currentFunction, type);
    const address = slot(b.i32);
    const words = [slot(b.i64), slot(b.i64)];
    const shared = new SharedWords(m, address, words);
    const read = (n: number) => m.local.get(n, b.i32);
    const loop = label + "-as-simd-word-scans";
    const loads = () => [
      m.local.set(address, m.i32.add(read(source), m.i32.shl(read(index), m.i32.const(4)))),
      ...words.map((word, i) => m.local.set(word, m.i64.load(i * 8, 1, read(address)))),
    ];
    const next = () => m.local.set(index, m.i32.add(read(index), m.i32.const(1)));
    const indices = new Set(scans.map(part => part.index));
    indices.delete(index);
    const masks = scans.map(part => packedMasks(part.delta));
    const grouped = this.schedule === "batch" && masks.every(mask => mask !== undefined)
      ? this.batched(scans, masks, shared, loads, next, slot) : [];
    const updates = scans.map((part, i) => {
      const mask = masks[i];
      // Each count occupies a different bit position in each byte. Combine
      // the two masks before popcount to avoid a second scalar reduction.
      const count = this.schedule === "pack" && mask
        ? m.i32.wrap(m.i64.popcnt(m.i64.or(shared.replace(mask[0]), m.i64.shr_u(shared.replace(mask[1]), m.i64.const(1)))))
        : shared.replace(part.delta);
      return m.local.set(part.accumulator, m.i32.add(read(part.accumulator), count));
    });
    return m.block(null, [
      m.local.set(index, m.i32.const(0)),
      ...grouped,
      m.loop(loop, m.if(m.i32.lt_u(read(index), read(blocks)), m.block(null, [
        ...loads(),
        ...updates,
        next(),
        m.br(loop),
      ]))),
      ...[...indices].map(other => m.local.set(other, read(index))),
    ]);
  }

  private batched(scans: readonly WordScan[], masks: readonly number[][], shared: SharedWords,
    loads: () => number[], next: () => number, slot: (type: number) => number): number[] {
    const m = this.module;
    const { index, blocks, label } = scans[0];
    const read = (i: number) => m.local.get(i, b.i32);
    const count = (i: number) => m.local.get(i, b.i64);
    const enough = () => m.i32.ge_u(m.i32.sub(read(blocks), read(index)), m.i32.const(64));
    const end = slot(b.i32);
    const words = scans.map(() => slot(b.i64));
    const outer = label + "-as-simd-word-scan-batch";
    const inner = outer + "-loop";
    const updates = masks.map(([low, high], i) => {
      const bit = (value: number) => m.i64.shr_u(shared.replace(value), m.i64.const(7));
      return m.local.set(words[i], m.i64.add(count(words[i]), m.i64.add(bit(low), bit(high))));
    });
    const flush = scans.map(({ accumulator }, i) => {
      const alternating = () => m.i64.const(0x00ff00ff00ff00ffn);
      const even = m.i64.and(count(words[i]), alternating());
      const odd = m.i64.and(m.i64.shr_u(count(words[i]), m.i64.const(8)), alternating());
      const total = m.i64.shr_u(
        m.i64.mul(m.i64.add(even, odd), m.i64.const(0x0001000100010001n)), m.i64.const(48));
      return m.local.set(accumulator, m.i32.add(read(accumulator), m.i32.wrap(total)));
    });
    // Each iteration adds at most two to a byte. Even when every byte
    // matches, 64 iterations fit without carrying between byte lanes.
    return [m.if(enough(), m.loop(outer, m.block(null, [
      ...words.map(word => m.local.set(word, m.i64.const(0))),
      m.local.set(end, m.i32.add(read(index), m.i32.const(64))),
      m.loop(inner, m.block(null, [...loads(), ...updates, next(),
        m.br(inner, m.i32.ne(read(index), read(end))),
      ])),
      ...flush, m.br(outer, enough()),
    ])))];
  }
}
