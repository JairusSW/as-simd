import b from "assemblyscript/binaryen";
import { binary, constant, local } from "./byte-loop.js";
import { ExpressionRewriter } from "./visitor.js";
import { foldWeightedBytes, weightedByteLoop } from "./weighted-sum.js";

function block(expr: number): number[] | undefined {
  if (b.getExpressionId(expr) !== b.BlockId) return;
  const n = b.getExpressionInfo(expr) as b.BlockInfo;
  return n.children;
}
function assignment(expr: number, tee = false) {
  if (b.getExpressionId(expr) !== b.LocalSetId) return;
  const n = b.getExpressionInfo(expr) as b.LocalSetInfo;
  return !!n.isTee === tee ? n : undefined;
}
function sumOf(expr: number, a: number, c: number): boolean {
  const n = binary(expr, b.AddInt32);
  return (
    !!n &&
    ((local(n.left) === a && local(n.right) === c) || (local(n.right) === a && local(n.left) === c))
  );
}
function step(expr: number, index: number, amount: number): boolean {
  const set = assignment(expr);
  const add = set && binary(set.value, b.AddInt32);
  return !!add && set.index === index && local(add.left) === index && constant(add.right, amount);
}
function loopBody(expr: number, count: number) {
  if (b.getExpressionId(expr) !== b.LoopId) return;
  const loop = b.getExpressionInfo(expr) as b.LoopInfo;
  if (b.getExpressionId(loop.body) !== b.IfId) return;
  const guard = b.getExpressionInfo(loop.body) as b.IfInfo;
  if (guard.ifFalse) return;
  const items = block(guard.ifTrue);
  if (items?.length !== count) return;
  if (b.getExpressionId(items[count - 1]) !== b.BreakId) return;
  const back = b.getExpressionInfo(items[count - 1]) as b.BreakInfo;
  if (!back.value && !back.condition && back.name === loop.name)
    return { condition: guard.condition, items };
  return undefined;
}
function indexedBase(addr: number, index: number): number | undefined {
  const add = binary(addr, b.AddInt32);
  if (!add) return;
  if (local(add.left) === index) return local(add.right);
  if (local(add.right) === index) return local(add.left);
  return undefined;
}

function copyBases(expr: number, width: number, index: number) {
  if (b.getExpressionId(expr) !== b.StoreId) return;
  const store = b.getExpressionInfo(expr) as b.StoreInfo;
  if (store.bytes !== width || store.offset || store.isAtomic) return;
  if (b.getExpressionId(store.value) !== b.LoadId) return;
  const load = b.getExpressionInfo(store.value) as b.LoadInfo;
  if (load.bytes !== width || load.offset || load.isAtomic) return;
  const dst = indexedBase(store.ptr, index),
    src = indexedBase(load.ptr, index);
  if (dst !== undefined && src !== undefined) return { dst, src };
  return undefined;
}
function remainingChunk(expr: number, size: number, pos: number) {
  const len = assignment(expr, true);
  if (!len || b.getExpressionId(len.value) !== b.SelectId) return;
  const select = b.getExpressionInfo(len.value) as b.SelectInfo;
  const left = assignment(select.ifTrue, true),
    right = assignment(select.ifFalse, true);
  const cmp = binary(select.condition, b.LtUInt32);
  if (!left || !right || !cmp || local(cmp.left) !== left.index || local(cmp.right) !== right.index)
    return;
  const diff = binary(left.value, b.SubInt32);
  if (b.getExpressionId(right.value) !== b.ConstId) return;
  const cap = b.getExpressionInfo(right.value) as b.ConstInfo;
  if (
    !diff ||
    local(diff.left) !== size ||
    local(diff.right) !== pos ||
    cap.type !== b.i32 ||
    cap.value === 0
  )
    return;
  return { len: len.index, temps: [left.index, right.index] };
}
function nontrappingReturn(expr: number): boolean {
  const id = b.getExpressionId(expr);
  if (id === b.LocalGetId || id === b.ConstId) return true;
  if (id !== b.UnaryId && id !== b.BinaryId) return false;
  const n = b.getExpressionInfo(expr);
  if (n.id === b.UnaryId) {
    const v = n as b.UnaryInfo;
    return v.op === b.ExtendUInt32 && nontrappingReturn(v.value);
  }
  if (n.id === b.BinaryId) {
    const op = n as b.BinaryInfo;
    return (
      (op.op === b.OrInt64 || op.op === b.ShlInt64) &&
      nontrappingReturn(op.left) &&
      nontrappingReturn(op.right)
    );
  }
  return false;
}

type WordCopy = { src: number; dst: number; effects: number[]; address: number; temps: number[] };
type CopySpan = {
  size: number; src: number; dst: number; length: 1 | 3; index?: number; destination?: number; words?: WordCopy;
};

function localIndex(expr: number, type: number): number | undefined {
  if (b.getExpressionId(expr) !== b.LocalGetId) return;
  const n = b.getExpressionInfo(expr) as b.LocalGetInfo;
  return n.type === type ? n.index : undefined;
}

// The portable vector copy loads both halves, publishes the high word,
// then stores the high half first so an out-of-bounds store writes neither.
function wordCopy(items: number[], index: number): WordCopy | undefined {
  const low = assignment(items[0]);
  if (!low || b.getExpressionId(items[1]) !== b.GlobalSetId) return;
  const high = b.getExpressionInfo(items[1]) as b.GlobalSetInfo;
  const saved = assignment(high.value, true);
  if (!saved || !high.name.endsWith("/__as_simd_v128_hi")) return;
  const loadWord = (expr: number, offset: number) => {
    if (b.getExpressionId(expr) !== b.LoadId) return;
    const n = b.getExpressionInfo(expr) as b.LoadInfo;
    return n.type === b.i64 && n.bytes === 8 && n.offset === offset && !n.isAtomic ? n : undefined;
  };
  const storeWord = (expr: number, offset: number, value: number) => {
    if (b.getExpressionId(expr) !== b.StoreId) return;
    const n = b.getExpressionInfo(expr) as b.StoreInfo;
    return n.bytes === 8 && n.offset === offset && !n.isAtomic && localIndex(n.value, b.i64) === value ? n : undefined;
  };
  const lower = loadWord(low.value, 0), upper = loadWord(saved.value, 8);
  const firstStore = storeWord(items[2], 8, saved.index), secondStore = storeWord(items[3], 0, low.index);
  if (!lower || !upper || !firstStore || !secondStore) return;
  const sourceAddress = assignment(lower.ptr, true), destAddress = assignment(firstStore.ptr, true);
  if (!sourceAddress || !destAddress || local(upper.ptr) !== sourceAddress.index ||
      local(secondStore.ptr) !== destAddress.index) return;
  const src = indexedBase(sourceAddress.value, index), dst = indexedBase(destAddress.value, index);
  if (src === undefined || dst === undefined) return;
  return {
    src, dst, effects: items.slice(0, 2), address: firstStore.ptr,
    temps: [sourceAddress.index, destAddress.index, low.index, saved.index],
  };
}

function bulkCopy(expr: number): CopySpan | undefined {
  if (b.getExpressionId(expr) !== b.MemoryCopyId) return;
  const { dest, source, size } = b.getExpressionInfo(expr) as b.MemoryCopyInfo;
  const captured = assignment(dest, true);
  const dst = captured?.index ?? local(dest), src = local(source), count = local(size);
  if (dst !== undefined && src !== undefined && count !== undefined)
    return { size: count, src, dst, length: 1, destination: captured ? dest : undefined };
  return undefined;
}

function copySpan(children: number[], i: number, allowWords: boolean): CopySpan | undefined {
  const init = assignment(children[i]);
  if (!init || !constant(init.value, 0)) return;
  const vector = loopBody(children[i + 1], 3) ?? (allowWords ? loopBody(children[i + 1], 6) : undefined),
    tail = loopBody(children[i + 2], 3);
  if (!vector || !tail) return;
  const cmp = binary(vector.condition, b.GeUInt32);
  const diff = cmp && binary(cmp.left, b.SubInt32);
  const size = diff && local(diff.left),
    idx = init.index;
  const tailCmp = binary(tail.condition, b.LtUInt32);
  if (
    !cmp ||
    !diff ||
    size === undefined ||
    !constant(cmp.right, 16) ||
    local(diff.right) !== idx ||
    !tailCmp ||
    local(tailCmp.left) !== idx ||
    local(tailCmp.right) !== size ||
    !step(vector.items.at(-2)!, idx, 16) ||
    !step(tail.items[1], idx, 1)
  )
    return;
  const words = vector.items.length === 6 ? wordCopy(vector.items, idx) : undefined;
  const v = vector.items.length === 6 ? words : copyBases(vector.items[0], 16, idx),
    t = copyBases(tail.items[0], 1, idx);
  if (!v || !t || v.src !== t.src || v.dst !== t.dst) return;
  return { index: idx, size, src: v.src, dst: v.dst, length: 3, words };
}

function chunkedReader(
  children: number[],
  i: number,
  copy: CopySpan,
) {
  const { index: idx, size, src, dst, length } = copy;
  const next = assignment(children[i + length]),
    chunks = loopBody(children[i + length + 1], 4);
  if (!next || !constant(next.value, 0) || !chunks) return;
  const bounds = binary(chunks.condition, b.LtUInt32),
    pos = next.index;
  if (!bounds || local(bounds.left) !== pos || local(bounds.right) !== size) return;

  // The two reductions between chunks must be local, nontrapping arithmetic.
  const a = assignment(chunks.items[0]),
    c = assignment(chunks.items[1]);
  const rem = (set: b.LocalSetInfo | undefined) => {
    const op = set && binary(set.value, b.RemUInt32);
    if (
      !op ||
      b.getExpressionId(op.right) !== b.ConstId ||
      b.getExpressionId(op.left) !== b.UnaryId
    )
      return;
    const divisor = b.getExpressionInfo(op.right) as b.ConstInfo;
    const wrap = b.getExpressionInfo(op.left) as b.UnaryInfo;
    if (divisor.value !== 0 && wrap.op === b.WrapInt64) return wrap.value;
    return undefined;
  };
  const low = rem(a),
    high = rem(c);
  const pair = low && assignment(low, true),
    shift = high && binary(high, b.ShrUInt64);
  if (!a || !c || !pair || !shift) return;
  if (
    b.getExpressionId(shift.left) !== b.LocalGetId ||
    b.getExpressionId(shift.right) !== b.ConstId
  )
    return;
  const saved = b.getExpressionInfo(shift.left) as b.LocalGetInfo;
  if (saved.index !== pair.index) return;
  const call =
    b.getExpressionId(pair.value) === b.CallId
      ? (b.getExpressionInfo(pair.value) as b.CallInfo)
      : undefined;
  const inlined = block(pair.value);
  const args = inlined?.slice(0, 4).map((x) => assignment(x));
  const operands = call?.operands ?? args?.map((arg) => arg?.value ?? 0);
  if (!operands || operands.length !== 4 || operands.some((x) => !x) || call?.isReturn) return;
  const [start, end, first, second] = operands,
    stop = binary(end, b.AddInt32);
  if (
    !sumOf(start, src, pos) ||
    !stop ||
    !sumOf(stop.left, src, pos) ||
    local(first) !== a.index ||
    local(second) !== c.index
  )
    return;
  const chunk = remainingChunk(stop.right, size, pos);
  const advance = assignment(chunks.items[2]);
  if (!chunk || advance?.index !== pos || !sumOf(advance.value, pos, chunk.len)) return;
  const slots = [size, src, dst, pos, a.index, c.index, pair.index, chunk.len, ...chunk.temps];
  if (idx !== undefined) slots.push(idx);
  if (copy.words) slots.push(...copy.words.temps);
  if (args) slots.push(...args.map((arg) => arg!.index));
  if (new Set(slots).size !== slots.length) return;

  return { low: low!, pair, call, inlined, args, operands };
}

// Find a complete copy followed by a chunked read of exactly the same bytes.
// Keep the original copy and read for overlap, wrap and trapping spans.
export class CopyChecksums extends ExpressionRewriter {
  rewrites = 0;
  private readonly copies = new Map<string, string>();
  constructor(module: b.Module, private readonly allowBulk = false,
    private readonly indexedSchedule?: "1" | "paired") {
    super(module);
  }

  protected rewrite(expr: number): number {
    const children = block(expr);
    if (!children || children.length < 3) return expr;
    for (let i = 0; i + 2 < children.length; i++) {
      const copy = (this.allowBulk ? bulkCopy(children[i]) : undefined) ??
        (i + 4 < children.length ? copySpan(children, i, this.indexedSchedule !== undefined) : undefined);
      if (!copy) continue;
      const read = chunkedReader(children, i, copy);
      if (!read) continue;
      const { size, index: idx } = copy;
      const { low, pair, call, inlined, args, operands } = read;
      const m = this.module;
      const raw = b as unknown as {
        _BinaryenFunctionAddVar(fn: number, type: number): number;
        _BinaryenLocalSetSetValue(node: number, value: number): void;
        _BinaryenBlockSetChildAt(node: number, at: number, value: number): void;
      };
      let fused: number, setDelta: number | undefined;
      let enabled: number;
      const pairedCopy = process.env["AS_SIMD_BULK_COPY_CHECKSUM"] === "paired" ||
        (copy.words !== undefined && this.indexedSchedule === "paired");
      const delta = () => m.i32.sub(m.local.get(copy.dst, b.i32), m.local.get(copy.src, b.i32));
      if (call) {
        const name = this.specialize(call.target, pairedCopy);
        if (!name) continue;
        enabled = raw._BinaryenFunctionAddVar(this.currentFunction, b.i32);
        fused = m.call(name, [...operands.map((x) => m.copyExpression(x)), delta()], b.i64);
      } else {
        if (
          inlined?.length !== 6 ||
          !args ||
          b.getExpressionId(inlined[4]) !== b.LoopId ||
          !nontrappingReturn(inlined[5])
        )
          continue;
        const scan = weightedByteLoop(inlined[4]);
        if (
          !scan ||
          scan.pointer !== args[0]!.index ||
          scan.end !== args[1]!.index ||
          scan.sum !== args[2]!.index ||
          scan.total !== args[3]!.index
        )
          continue;
        enabled = raw._BinaryenFunctionAddVar(this.currentFunction, b.i32);
        const d = raw._BinaryenFunctionAddVar(this.currentFunction, b.i32);
        const label = scan.loop.name + ".as-simd-copy-" + d;
        const g = (n: number) => m.local.get(n, b.i32);
        const original = m.loop(
          label,
          m.if(
            m.i32.lt_u(g(scan.pointer), g(scan.end)),
            m.block(null, [
              ...scan.updates.map((x) => m.copyExpression(x)),
              m.local.set(scan.pointer, m.i32.add(g(scan.pointer), m.i32.const(1))),
              m.br(label),
            ]),
          ),
        );
        fused = foldWeightedBytes(m, this.currentFunction, original, d, false, pairedCopy);
        if (fused === original) continue;
        raw._BinaryenBlockSetChildAt(pair.value, 4, m.if(g(enabled), fused, inlined[4]));
        setDelta = m.local.set(d, delta());
      }
      const g = (n: number) => m.local.get(n, b.i32);
      const last = (base: number) => m.i64.add(m.i64.extend_u(g(base)), m.i64.extend_u(g(size)));
      const limit = () => m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16));
      const safe = m.i32.and(
        m.i64.le_u(last(copy.src), limit()),
        m.i32.and(
          m.i64.lt_u(last(copy.src), m.i64.const(0x100000000n)),
          m.i64.le_u(last(copy.dst), limit()),
        ),
      );
      const disjoint = m.i32.or(
        m.i64.le_u(last(copy.src), m.i64.extend_u(g(copy.dst))),
        m.i64.le_u(last(copy.dst), m.i64.extend_u(g(copy.src))),
      );
      const setup = [...(setDelta ? [setDelta] : []), m.local.set(enabled, m.i32.and(safe, disjoint))];
      if (idx === undefined) {
        // simplify-locals can move a destination assignment into the first
        // copy operand. Evaluate it before inspecting the ranges in either arm.
        const original = copy.destination === undefined ? children[i] : m.memory.copy(g(copy.dst), g(copy.src), g(size));
        raw._BinaryenBlockSetChildAt(expr, i, m.block(null, [
          ...(copy.destination === undefined ? [] : [m.drop(copy.destination)]),
          ...setup,
          m.if(m.i32.eqz(g(enabled)), original),
        ]));
      } else {
        const replay: number[] = [];
        if (copy.words) {
          // Reproduce the final vector's scratch and temporary assignments.
          // The combined scan will write the payload, including that vector.
          const aligned = m.i32.and(g(size), m.i32.const(-16));
          replay.push(m.if(m.i32.ge_u(g(size), m.i32.const(16)), m.block(null, [
            m.local.set(idx, m.i32.sub(aligned, m.i32.const(16))),
            ...copy.words.effects.map(effect => m.copyExpression(effect)),
            m.drop(m.copyExpression(copy.words.address)),
          ])));
        }
        raw._BinaryenBlockSetChildAt(expr, i, m.block(null, [children[i], ...setup]));
        const finish = m.local.set(idx, g(size));
        raw._BinaryenBlockSetChildAt(expr, i + 1, m.if(g(enabled),
          replay.length ? m.block(null, [...replay, finish]) : finish, m.block(null, [children[i + 1], children[i + 2]])));
        raw._BinaryenBlockSetChildAt(expr, i + 2, m.block(null, []));
      }
      if (call) raw._BinaryenLocalSetSetValue(low, m.if(g(enabled), fused, pair.value));
      this.rewrites++;
      i += copy.length + 1;
    }
    return expr;
  }

  private specialize(target: string, pairedCopy: boolean): string | undefined {
    const key = target + (pairedCopy ? ":paired" : ":stream");
    const found = this.copies.get(key);
    if (found) return found;
    const m = this.module,
      fn = m.getFunction(target);
    if (!fn) return;
    const f = b.getFunctionInfo(fn);
    if (
      !f.body ||
      f.vars.length ||
      f.results !== b.i64 ||
      b.expandType(f.params).length !== 4 ||
      b.expandType(f.params).some((t) => t !== b.i32)
    )
      return;
    const parts = block(f.body);
    if (
      parts?.length !== 2 ||
      b.getExpressionId(parts[0]) !== b.LoopId ||
      !nontrappingReturn(parts[1])
    )
      return;
    const parsed = weightedByteLoop(parts[0]);
    if (parsed?.pointer !== 0 || parsed.end !== 1) return;
    let name = target + ".as-simd-copy";
    while (m.getFunction(name)) name += ".";
    const copy = m.addFunction(name, b.createType(Array(5).fill(b.i32)), b.i64, [], m.i64.const(0));
    const original = m.copyExpression(parts[0]);
    const folded = foldWeightedBytes(m, copy, original, 4, false, pairedCopy);
    if (folded === original) {
      m.removeFunction(name);
      return;
    }
    (
      b as unknown as {
        _BinaryenFunctionSetBody(fn: number, body: number): void;
      }
    )._BinaryenFunctionSetBody(copy, m.block(null, [folded, m.copyExpression(parts[1])], b.i64));
    this.copies.set(key, name);
    return name;
  }
}
