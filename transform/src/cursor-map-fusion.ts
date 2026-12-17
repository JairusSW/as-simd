import b from "assemblyscript/binaryen";
import { binary, constant, decrementingCounter, local } from "./byte-loop.js";
import { hasNibbleTableRegisterMap, hasPackedWordRegisterMap, nibbleTableRegisterMap,
  packedNibbleRegisterMap, packedWordRegisterMap } from "./nibble-tables.js";
import { ExpressionRewriter } from "./visitor.js";

function node<T extends b.ExpressionInfo>(expr: number, id: number): T | undefined {
  return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) as T : undefined;
}

function scalarSet(expr: number): b.LocalSetInfo | undefined {
  const set = node<b.LocalSetInfo>(expr, b.LocalSetId);
  return set && !set.isTee && b.getExpressionType(set.value) === b.i32 ? set : undefined;
}

function pureReset(expr: number, updated: ReadonlySet<number>): boolean {
  const n = b.getExpressionInfo(expr);
  if (n.id === b.ConstId) return n.type === b.i32;
  if (n.id === b.LocalGetId) return n.type === b.i32 && !updated.has((n as b.LocalGetInfo).index);
  const bin = n as b.BinaryInfo;
  return n.id === b.BinaryId && [b.AddInt32, b.SubInt32, b.ShlInt32].includes(bin.op) &&
    pureReset(bin.left, updated) && pureReset(bin.right, updated);
}

const wordOperations = new Set([b.AndInt64, b.OrInt64, b.XorInt64, b.ShlInt64, b.ShrUInt64,
  b.ShrSInt64, b.AddInt64, b.SubInt64, b.MulInt64]);

function cursorPass(expr: number, bytes: 8 | 16, stride = bytes) {
  const type = bytes === 8 ? b.i64 : b.v128;
  const loop = node<b.LoopInfo>(expr, b.LoopId);
  const header = loop && node<b.BlockInfo>(loop.body, b.BlockId);
  const gate = node<b.IfInfo>(header?.children[1] ?? 0, b.IfId);
  const counter = header && gate && decrementingCounter(header, gate);
  const body = gate && node<b.BlockInfo>(gate.ifTrue, b.BlockId);
  if (!loop || !counter || !body || body.children.length < 4 || body.children.length > 16) return;
  const back = node<b.BreakInfo>(body.children.at(-1)!, b.BreakId);
  if (!back || back.name !== loop.name || back.value || back.condition) return;
  const storeIndex = body.children.findIndex(value => b.getExpressionId(value) === b.StoreId);
  if (storeIndex < 0) return;
  const store = node<b.StoreInfo>(body.children[storeIndex], b.StoreId)!;
  const dst = local(store.ptr);
  if (dst === undefined || store.bytes !== bytes || store.offset < 0 || store.offset >= stride || store.isAtomic ||
      b.getExpressionType(store.value) !== type) return;
  const locals = body.children.slice(0, storeIndex);
  const reads = new Set<number>(), writes = new Set<number>(), incoming = new Set<number>();
  const offsets = new Map<number, Set<number>>();
  let budget = 256;
  function pure(value: number): boolean {
    if (--budget < 0) return false;
    const n = b.getExpressionInfo(value);
    switch (n.id) {
      case b.ConstId: return n.type === type;
      case b.LocalGetId: {
        if (n.type !== type) return false;
        const i = (n as b.LocalGetInfo).index;
        if (!writes.has(i)) incoming.add(i);
        return true;
      }
      case b.LocalSetId: {
        const set = n as b.LocalSetInfo;
        if (b.getExpressionType(set.value) !== type || !pure(set.value)) return false;
        writes.add(set.index);
        return true;
      }
      case b.LoadId: {
        const load = n as b.LoadInfo;
        const src = local(load.ptr);
        if (src === undefined || load.type !== type || load.bytes !== bytes || load.isAtomic ||
            load.offset < 0 || load.offset >= stride || load.offset % bytes) return false;
        reads.add(src);
        const seen = offsets.get(src) ?? new Set<number>();
        seen.add(load.offset);
        offsets.set(src, seen);
        return true;
      }
      case b.BlockId: {
        const block = n as b.BlockInfo;
        return block.children.every(pure);
      }
      case b.UnaryId: {
        const value = (n as b.UnaryInfo).value;
        return n.type === b.v128 && (b.getExpressionId(value) === b.ConstId || pure(value));
      }
      case b.BinaryId:
      case b.SIMDShuffleId: {
        const args = n as b.BinaryInfo;
        return n.type === type && (bytes === 16 || wordOperations.has(args.op)) && pure(args.left) && pure(args.right);
      }
      case b.SIMDShiftId: {
        const shift = n as b.SIMDShiftInfo;
        return b.getExpressionId(shift.shift) === b.ConstId && pure(shift.vec);
      }
      case b.SIMDTernaryId: {
        const ternary = n as b.SIMDTernaryInfo;
        return pure(ternary.a) && pure(ternary.b) && pure(ternary.c);
      }
      default: return false;
    }
  }
  const statements = [];
  const written = new Set<number>();
  let split = 0;
  for (; split < body.children.length - 1; ++split) {
    const expr = body.children[split];
    if (scalarSet(expr)) break;
    const output = node<b.StoreInfo>(expr, b.StoreId);
    if (output) {
      if (local(output.ptr) !== dst || output.bytes !== bytes || output.offset < 0 || output.offset >= stride || output.offset % bytes ||
          output.isAtomic || written.has(output.offset) || !pure(output.value)) return;
      written.add(output.offset);
    } else {
      const set = node<b.LocalSetInfo>(expr, b.LocalSetId);
      if (!set || set.isTee || b.getExpressionType(set.value) !== type ||
          (stride === bytes && written.size) || !pure(expr)) return;
    }
    statements.push({ expr, output });
  }
  if (written.size !== stride / bytes || !reads.size || reads.size > 3 || reads.has(dst) ||
      [...incoming].some(i => writes.has(i))) return;
  const cursors = new Set([dst, ...reads]);
  if (cursors.has(counter.saved) || cursors.has(counter.counter)) return;
  for (const child of body.children.slice(split, -1)) {
    const set = scalarSet(child);
    if (!set || !cursors.delete(set.index)) return;
    const step = binary(set.value, b.AddInt32);
    if (!step || local(step.left) !== set.index || !constant(step.right, stride)) return;
  }
  if (cursors.size) return;
  return { label: loop.name, ...counter, dst, reads, writes, incoming, locals, store, offsets, statements };
}

type CursorPass = NonNullable<ReturnType<typeof cursorPass>>;

function xorLoadCursors(expr: number): [number, number] | undefined {
  const xor = binary(expr, b.XorVec128);
  const left = xor && node<b.LoadInfo>(xor.left, b.LoadId);
  const right = xor && node<b.LoadInfo>(xor.right, b.LoadId);
  const a = left && local(left.ptr), d = right && local(right.ptr);
  return a !== undefined && d !== undefined && a !== d ? [a, d] : undefined;
}

type PackedMap = NonNullable<ReturnType<typeof packedNibbleRegisterMap>>;
type MixedCursorMap = { map: PackedMap; sources: [number, number]; parity: number };

function mixedCursorMap(first: CursorPass, next: CursorPass, common: ReadonlyMap<number, number>): MixedCursorMap | undefined {
  if (first.locals.length || next.locals.length || first.reads.size !== 2 || next.writes.size || common.size !== 1) return;
  const map = packedNibbleRegisterMap(first.store.value);
  const sources = map && xorLoadCursors(map.anchor);
  const outputs = xorLoadCursors(next.store.value);
  if (!map || !sources || !outputs || !outputs.includes(first.dst)) return;
  const parity = common.get(outputs.find(cursor => cursor !== first.dst)!);
  return parity !== undefined && sources.includes(parity) ? { map, sources, parity } : undefined;
}

class CursorLoads extends ExpressionRewriter {
  private load!: (source: number, offset: number) => number;

  replace(expr: number, load: (source: number, offset: number) => number): number {
    this.load = load;
    return this.visit(this.module.copyExpression(expr));
  }

  protected rewrite(expr: number): number {
    const load = node<b.LoadInfo>(expr, b.LoadId);
    if (load) return this.load(local(load.ptr)!, load.offset);
    // The matcher allows only straight-line value blocks, so the copied
    // block's label is never a branch target.
    const block = node<b.BlockInfo>(expr, b.BlockId);
    return block?.name ? this.module.block(null, block.children, block.type) : expr;
  }
}

const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };

/** Fuse two ascending, pointwise passes when the consumer restarts the producer's write cursor. */
export class CursorMapFusion extends ExpressionRewriter {
  rewrites = 0;
  readonly rewrittenFunctions = new Set<number>();

  constructor(m: b.Module, private readonly width: number, private readonly stage: boolean,
    private readonly compactGuard: boolean, private readonly tuned: boolean, private readonly gpBlocks = 0,
    private readonly bytes: 8 | 16 = 16, private readonly pairs = false) {
    super(m);
  }

  protected rewrite(expr: number): number {
    const block = node<b.BlockInfo>(expr, b.BlockId);
    if (!block || block.children.length < 3) return expr;
    const children: number[] = [];
    for (let i = 0; i < block.children.length; ++i) {
      const stride = this.pairs ? 16 : this.bytes;
      const first = cursorPass(block.children[i], this.bytes, stride);
      const reset = first && scalarSet(block.children[i + 1]);
      const next = first && reset?.index === first.dst ? cursorPass(block.children[i + 2], this.bytes, stride) : undefined;
      if (!first || !reset || !next) {
        children.push(block.children[i]);
        continue;
      }
      const updated = new Set([first.dst, first.counter, first.saved, ...first.reads]);
      const otherReads = [...next.reads].filter(src => src !== first.dst);
      if (!next.reads.has(first.dst) || next.dst === first.dst ||
          [next.dst, next.counter, ...otherReads].some(i => updated.has(i)) ||
          !pureReset(reset.value, updated) ||
          [...first.incoming].some(i => next.writes.has(i)) || [...next.incoming].some(i => first.writes.has(i))) {
        children.push(block.children[i]);
        continue;
      }
      // Recognize a borrowed input cursor in the producer setup. Equality is
      // also checked at runtime before substituting that input's vector.
      const aliases = new Map<number, number>();
      let start = i;
      while (start > 0 && i - start < 8 && scalarSet(block.children[start - 1])) --start;
      for (let j = start; j < i; ++j) {
        const set = scalarSet(block.children[j])!;
        const value = local(set.value);
        aliases.set(set.index, value === undefined ? -j - 1 : aliases.get(value) ?? value);
      }
      const common = new Map<number, number>();
      const root = (src: number) => aliases.get(src) ?? src;
      for (const src of otherReads) {
        const same = [...first.reads].find(candidate => root(candidate) === root(src) &&
          [...next.offsets.get(src)!].every(offset => first.offsets.get(candidate)?.has(offset)));
        if (same !== undefined) common.set(src, same);
      }
      // The measured shape has two live outputs, a byte map, and a common
      // input that can be forwarded to the second pass without reloading it.
      const packed = this.bytes === 8;
      if (this.tuned && (first.reads.size !== 2 || next.reads.size !== 2 || common.size !== 1 || !this.pairs && (
          !binary(next.store.value, packed ? b.XorInt64 : b.XorVec128) ||
          !(packed ? hasPackedWordRegisterMap(first.store.value) : hasNibbleTableRegisterMap(this.module, first.store.value))))) {
        children.push(block.children[i]);
        continue;
      }
      const mixed = this.gpBlocks ? mixedCursorMap(first, next, common) : undefined;
      if (this.gpBlocks && !mixed) {
        children.push(block.children[i]);
        continue;
      }
      children.push(this.fuse(first, next, reset.value, common, block.children.slice(i, i + 3), mixed));
      ++this.rewrites;
      this.rewrittenFunctions.add(this.currentFunction);
      i += 2;
    }
    return children.length === block.children.length ? expr : this.module.block(block.name, children, block.type);
  }

  private fuse(first: CursorPass, next: CursorPass, reset: number, common: ReadonlyMap<number, number>,
    original: number[], mixed?: MixedCursorMap) {
    const m = this.module, i = m.i32, l = m.i64;
    const bytes = this.bytes, packed = bytes === 8, type = packed ? b.i64 : b.v128;
    const stride = this.pairs ? 16 : bytes;
    const memory = packed ? m.i64 : m.v128;
    const slot = (type: number) => raw._BinaryenFunctionAddVar(this.currentFunction, type);
    const at = (n: number) => m.local.get(n, b.i32);
    const valueAt = (n: number) => m.local.get(n, type);
    const wide = (n: number) => l.extend_u(at(n));
    const span = slot(b.i64), capacity = slot(b.i64), offset = slot(b.i32), remaining = slot(b.i32);
    const readSpan = () => m.local.get(span, b.i64);
    const limit = () => m.local.get(capacity, b.i64);
    const end = (start: number) => l.add(wide(start), readSpan());
    const out: [number, number] = [first.dst, next.dst];
    const inputs = new Set([...first.reads, ...[...next.reads].filter(src => src !== first.dst && !common.has(src))]);
    const separate = (a: number, d: number) => {
      if (!this.compactGuard) return i.or(l.le_u(end(a), wide(d)), l.le_u(end(d), wide(a)));
      // Both spans fit linear memory. The backwards distance around the
      // 32-bit address space is therefore also at least one span.
      return i.and(i.ge_u(i.sub(at(a), at(d)), i.wrap(readSpan())),
        i.ge_u(i.sub(at(d), at(a)), i.wrap(readSpan())));
    };
    const checks = [i.eq(at(first.counter), at(next.counter)), i.eq(at(first.dst), m.copyExpression(reset)),
      ...[...common].map(([src, same]) => i.eq(at(src), at(same))),
      ...(this.compactGuard ? [l.ge_u(limit(), readSpan())] : []),
      ...[...inputs, ...out].map(src => this.compactGuard ? l.le_u(wide(src), l.sub(limit(), readSpan())) :
        l.le_u(end(src), limit())),
      separate(...out),
      ...out.flatMap(dst => [...inputs].map(src => separate(dst, src))),
    ];
    const replace = new CursorLoads(m);
    const address = (cursor: number) => i.add(at(cursor), at(offset));
    const producer = (byte: number, saved: number, bank: ReadonlyMap<number, number>) => {
      const load = (src: number) => valueAt(bank.get(src)!);
      const value = replace.replace(first.store.value, load);
      const lookup = packed ? packedWordRegisterMap(m, this.currentFunction, value) :
        process.env["AS_SIMD_NIBBLE_TABLES"] !== "0" ? nibbleTableRegisterMap(m, this.currentFunction, value) : 0;
      return [
        ...[...bank].map(([src, temp]) => m.local.set(temp, memory.load(byte, 1, address(src)))),
        ...first.locals.map(expr => replace.replace(expr, load)),
        memory.store(byte, first.store.align, address(first.dst), m.local.tee(saved, lookup || value, type)),
      ];
    };
    const consumer = (byte: number, saved: number, bank: ReadonlyMap<number, number>) => {
      const load = (src: number) => src === first.dst ? valueAt(saved) :
        common.has(src) ? valueAt(bank.get(common.get(src)!)!) : memory.load(byte, 1, address(src));
      return [...next.locals.map(expr => replace.replace(expr, load)),
        memory.store(byte, next.store.align, address(next.dst), replace.replace(next.store.value, load))];
    };
    const pairs = (byte: number): [number[], number[]] => {
      const saved = [slot(b.i64), slot(b.i64)];
      const bank = new Map([...first.offsets].map(([src, offsets]) => [src,
        new Map([...offsets].map(offset => [offset, slot(b.i64)]))]));
      const loadFirst = (src: number, offset: number) => valueAt(bank.get(src)!.get(offset)!);
      const loadNext = (src: number, offset: number) => src === first.dst ? valueAt(saved[offset / 8]) :
        common.has(src) ? loadFirst(common.get(src)!, offset) : l.load(byte + offset, 1, address(src));
      const emit = (pass: CursorPass, load: typeof loadFirst, publish: boolean) => pass.statements.map(({ expr, output }) => {
        if (!output) return replace.replace(expr, load);
        const value = replace.replace(output.value, load);
        return l.store(byte + output.offset, output.align, address(pass.dst),
          publish ? m.local.tee(saved[output.offset / 8], value, b.i64) : value);
      });
      return [[...bank].flatMap(([src, offsets]) => [...offsets].map(([offset, slot]) =>
        m.local.set(slot, l.load(byte + offset, 1, address(src)))))
        .concat(emit(first, loadFirst, true)), emit(next, loadNext, false)];
    };
    const wordPair = (byte: number, plan: MixedCursorMap): [number[], number[]] => {
      const firstOutput: number[] = [], secondOutput: number[] = [];
      const other = plan.sources.find(src => src !== plan.parity)!;
      const word = (n: number) => m.local.get(n, b.i64);
      for (const delta of [byte, byte + 8]) {
        const parity = slot(b.i64), seed = slot(b.i64), saved = slot(b.i64);
        firstOutput.push(
          m.local.set(parity, l.load(delta, 1, address(plan.parity))),
          m.local.set(seed, l.xor(word(parity), l.load(delta, 1, address(other)))),
          l.store(delta, 1, address(first.dst),
            m.local.tee(saved, plan.map.emit(m, this.currentFunction, () => word(seed)), b.i64)),
        );
        const consume = l.store(delta, 1, address(next.dst), l.xor(word(parity), word(saved)));
        // Wago's ARM64 backend has fewer GP registers available while
        // lowering the staged stores. Retire a word before starting the next.
        (this.compactGuard ? firstOutput : secondOutput).push(consume);
      }
      return [firstOutput, secondOutput];
    };
    const groups = (width: number, staged: boolean) => {
      const steps = Array.from({ length: width }, (_, index) => {
        if (this.pairs) return pairs(index * stride);
        // Finish every group with native SIMD. Only the final iteration's
        // local writes can be observed beyond these independent maps.
        if (mixed && index >= width - this.gpBlocks - 1 && index < width - 1) return wordPair(index * 16, mixed);
        const saved = slot(type);
        const bank = new Map([...first.reads].map(src => [src, slot(type)]));
        return [producer(index * bytes, saved, bank), consumer(index * bytes, saved, bank)];
      });
      const work = staged ? [...steps.map(step => step[0]), ...steps.map(step => step[1])].flat() : steps.flat(2);
      const label = first.label + "-as-simd-cursor-map-" + width;
      const enough = () => i.ge_u(at(remaining), i.const(width));
      return m.if(enough(), m.loop(label, m.block(null, [...work,
        m.local.set(offset, i.add(at(offset), i.const(width * stride))),
        m.local.set(remaining, i.sub(at(remaining), i.const(width))),
        m.br(label, enough()),
      ])));
    };
    // Keep the original live-out pointer and post-decrement states.
    const finish = (pass: CursorPass) => [
      ...[pass.dst, ...pass.reads].map(cursor => m.local.set(cursor, i.add(at(cursor), at(offset)))),
      m.local.set(pass.saved, i.const(0)),
      m.local.set(pass.counter, i.const(-1)),
    ];
    const exit = first.label + "-as-simd-cursor-map-exit";
    const fast = m.block(null, [
      m.local.set(offset, i.const(0)), m.local.set(remaining, at(first.counter)),
      ...(this.width === 1 ? [] : [groups(this.width, this.stage)]), groups(1, false),
      ...finish(first), m.copyExpression(original[1]), ...finish(next), m.br(exit),
    ]);
    const guarded = m.if(i.and(i.ge_u(at(first.counter), i.const(8)), i.lt_u(at(first.counter), i.const(0x100000000 / stride))),
      m.block(null, [
        m.local.set(span, l.shl(wide(first.counter), l.const(stride === 8 ? 3 : 4))),
        m.local.set(capacity, l.shl(l.extend_u(m.memory.size()), l.const(16))),
        m.if(checks.reduce((a, d) => i.and(a, d)), fast),
      ]));
    return m.block(exit, [guarded, ...original]);
  }
}
