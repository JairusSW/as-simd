import b from "assemblyscript/binaryen";
import { binary, constant, local } from "./byte-loop.js";
import { fillPattern, invariantPattern, patternFillMinimum, repeatCopyMode, repeatCopyTileBytes, repeatCopyTileMinimum, uniformByte } from "./pattern-fill.js";
import { preserveFunctions } from "./no-inline.js";

const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };
type Address = () => number;
type RepeatCopySlots = { label: string; written: number; chunk: number; tile?: number };
const vectorCopyMinimum = 262144;

function copyFitsOrder(m: b.Module, dst: Address, src: Address, bytes: Address, repeat: boolean): number {
  return m.i32.or(m.i32.le_u(dst(), src()),
    m.i32.ge_u(m.i32.sub(dst(), src()), repeat ? m.i32.const(16) : bytes()));
}

function repeatCopySlots(func: number, label: string): RepeatCopySlots {
  return {
    label: label + "-as-simd-repeat-copy",
    written: raw._BinaryenFunctionAddVar(func, b.i32),
    chunk: raw._BinaryenFunctionAddVar(func, b.i32),
    tile: repeatCopyMode() !== "growth" ? raw._BinaryenFunctionAddVar(func, b.i32) : undefined,
  };
}

// Call only for an in-bounds copy whose forward order has already been checked.
function copySpan(m: b.Module, dst: Address, src: Address, bytes: Address, repeat?: RepeatCopySlots,
  direct = m.memory.copy(dst(), src(), bytes())): number {
  if (!repeat) return direct;
  const { label, written, chunk, tile } = repeat;
  const get = (index: number) => m.local.get(index, b.i32);
  const gap = () => m.i32.sub(dst(), src());
  const ready = () => m.i32.add(gap(), get(written));
  const remaining = () => m.i32.sub(bytes(), get(written));
  // For a gap of at least 16, the initialized prefix covers each original
  // vector load, including loads at an unaligned distance.
  const expand = (cap: number | undefined, name: string) => {
    const available = () => cap === undefined ? ready()
      : m.select(m.i32.lt_u(ready(), get(cap)), ready(), get(cap));
    return m.block(null, [
      // CLZ finds the smallest number of doublings that reaches the tile size.
      ...(cap === undefined ? [] : [m.local.set(cap, m.select(m.i32.lt_u(gap(), m.i32.const(repeatCopyTileBytes)),
        m.i32.shl(gap(), m.i32.sub(m.i32.clz(gap()), m.i32.const(Math.clz32(repeatCopyTileBytes)))), gap()))]),
      m.local.set(written, m.i32.const(0)),
      m.loop(name, m.block(null, [
        m.local.set(chunk, m.select(m.i32.lt_u(available(), remaining()), available(), remaining())),
        m.memory.copy(m.i32.add(dst(), get(written)), src(), get(chunk)),
        m.local.set(written, m.i32.add(get(written), get(chunk))),
        m.br(name, m.i32.lt_u(get(written), bytes())),
      ])),
    ]);
  };
  const propagate = repeatCopyMode() === "adaptive" ?
    m.if(m.i32.ge_u(bytes(), m.i32.const(repeatCopyTileMinimum)), expand(tile, label + "-tile"), expand(undefined, label)) :
    expand(tile, label);
  return m.if(copyFitsOrder(m, dst, src, bytes, false), direct, propagate);
}

// The span guard has already checked both buffers and their forward order.
// Stage one group of loads before issuing its stores, keeping a single offset
// live for both streams. Use bulk memory to finish the final partial group.
function vectorCopy(m: b.Module, func: number, label: string, dst: Address, src: Address, bytes: Address,
  width: 4 | 8): number {
  const step = width * 16;
  const offset = raw._BinaryenFunctionAddVar(func, b.i32);
  const position = () => m.local.get(offset, b.i32);
  const dstAt = () => m.i32.add(dst(), position());
  const srcAt = () => m.i32.add(src(), position());
  const stop = () => m.i32.and(bytes(), m.i32.const(-step));
  const vectors = Array.from({ length: width }, () => raw._BinaryenFunctionAddVar(func, b.v128));
  const copy = m.block(null, [
    m.local.set(offset, m.i32.const(0)),
    m.loop(label, m.block(null, [
      ...vectors.map((vector, index) => m.local.set(vector, m.v128.load(index * 16, 1, srcAt()))),
      ...vectors.map((vector, index) => m.v128.store(index * 16, 1, dstAt(), m.local.get(vector, b.v128))),
      m.local.set(offset, m.i32.add(position(), m.i32.const(step))),
      m.br(label, m.i32.lt_u(position(), stop())),
    ])),
    m.memory.copy(dstAt(), srcAt(), m.i32.sub(bytes(), position())),
  ]);
  return m.if(m.i32.ge_u(bytes(), m.i32.const(vectorCopyMinimum)),
    m.if(m.i32.ne(dst(), src()), copy), m.memory.copy(dst(), src(), bytes()));
}

function localIndex(expr: number): number | undefined {
  const info = b.getExpressionInfo(expr);
  if (info.id === b.LocalGetId) return (info as b.LocalGetInfo).index;
  return undefined;
}

const equalInputOperations = new Map<number, "copy" | 0 | 255>();
for (const op of [
  b.AndVec128, b.OrVec128, b.AvgrUVecI8x16, b.AvgrUVecI16x8,
  b.MinSVecI8x16, b.MinUVecI8x16, b.MaxSVecI8x16, b.MaxUVecI8x16,
  b.MinSVecI16x8, b.MinUVecI16x8, b.MaxSVecI16x8, b.MaxUVecI16x8,
  b.MinSVecI32x4, b.MinUVecI32x4, b.MaxSVecI32x4, b.MaxUVecI32x4,
]) equalInputOperations.set(op, "copy");
for (const op of [
  b.AndNotVec128, b.XorVec128, b.SubVecI8x16, b.SubVecI16x8, b.SubVecI32x4, b.SubVecI64x2,
  b.SubSatSVecI8x16, b.SubSatUVecI8x16, b.SubSatSVecI16x8, b.SubSatUVecI16x8,
  b.NeVecI8x16, b.NeVecI16x8, b.NeVecI32x4, b.NeVecI64x2,
]) equalInputOperations.set(op, 0);
for (const op of [b.EqVecI8x16, b.EqVecI16x8, b.EqVecI32x4, b.EqVecI64x2])
  equalInputOperations.set(op, 255);

function node<T extends b.ExpressionInfo>(expr: number, id: number): T | undefined {
  return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) as T : undefined;
}

type EqualInputs = { left: number; right: number; result: { source: number } | 0 | 255 };
type EqualInputBulkKind = "copy" | "fill";
type BitwiseTruth = (left: number, right: number) => number;
const bitwiseTruth = new Map<number, BitwiseTruth>([
  [b.AndVec128, (left, right) => left & right],
  [b.AndNotVec128, (left, right) => left & ~right],
  [b.OrVec128, (left, right) => left | right],
  [b.XorVec128, (left, right) => left ^ right],
]);

/** Prove which bitwise results become constant or a single input after substitution. */
function equalBitwiseInputs(value: number, load: (expr: number) => number | undefined, tree: boolean) {
  // Each column gives the value of one input in every row of the truth table.
  const columns = [0xaaaa, 0xcccc, 0xf0f0, 0xff00];
  const all = 0xffff;
  const inputs: number[] = [];
  let budget = 24;
  function term(expr: number, depth: number): number | undefined {
    if (--budget < 0) return;
    const input = load(expr);
    if (input !== undefined) {
      const prior = tree ? inputs.indexOf(input) : -1;
      return columns[prior < 0 ? inputs.push(input) - 1 : prior];
    }
    if (!tree && depth >= 2) return;
    const pair = node<b.BinaryInfo>(expr, b.BinaryId);
    if (pair) {
      const combine = bitwiseTruth.get(pair.op);
      if (!combine) return;
      const left = term(pair.left, depth + 1), right = term(pair.right, depth + 1);
      return left !== undefined && right !== undefined ? combine(left, right) & all : undefined;
    }
    if (!tree) return;
    const unary = node<b.UnaryInfo>(expr, b.UnaryId);
    if (unary?.op === b.NotVec128) {
      const operand = term(unary.value, depth + 1);
      return operand === undefined ? undefined : operand ^ all;
    }
    const select = node<b.SIMDTernaryInfo>(expr, b.SIMDTernaryId);
    if (select?.op === b.BitselectVec128) {
      const left = term(select.a, depth + 1), right = term(select.b, depth + 1);
      const mask = term(select.c, depth + 1);
      if (left !== undefined && right !== undefined && mask !== undefined)
        return (left & mask) | (right & ~mask);
    }
    return undefined;
  }
  const table = term(value, 0);
  if (table === undefined || (tree ? inputs.length < 3 || inputs.length > columns.length : inputs.length !== 3)) return;
  const alternatives: EqualInputs[] = [];
  for (let i = 0; i < inputs.length; ++i) {
    for (let j = i + 1; j < inputs.length; ++j) {
      const agree = (columns[i] ^ columns[j]) ^ all;
      const result = table & agree;
      const column = inputs.findIndex((_, k) => (columns[k] & agree) === result);
      if (result === 0 || result === agree || column >= 0)
        alternatives.push({ left: inputs[i], right: inputs[j],
          result: result === 0 ? 0 : result === agree ? 255 : { source: inputs[column] } });
    }
  }
  return alternatives.length ? { inputs, alternatives } : undefined;
}

type EqualInputBulkHelpers = { names: Map<EqualInputBulkKind, string>; preserveCalls: boolean };

function equalInputBulkHelper(m: b.Module, kind: EqualInputBulkKind, helpers: EqualInputBulkHelpers,
  repeatCopy: boolean): string {
  const existing = helpers.names.get(kind);
  if (existing) return existing;
  let name = `as-simd.equal-input-${kind}`;
  while (m.getFunction(name)) name += ".";
  const get = (index: number) => m.local.get(index, b.i32);
  const dst = () => get(0), src = () => get(1), bytes = () => get(2);
  const limit = () => m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16));
  const inside = (pointer: number) =>
    m.i64.le_u(m.i64.add(m.i64.extend_u(get(pointer)), m.i64.extend_u(bytes())), limit());
  const inBounds = m.i32.and(inside(0), inside(1));
  const checked = kind === "copy" ? m.i32.and(inBounds, copyFitsOrder(m, dst, src, bytes, repeatCopy)) : inBounds;
  const repeat = kind === "copy" && repeatCopy ? {
    label: name + "-as-simd-repeat-copy", written: 3, chunk: 4,
    tile: repeatCopyMode() !== "growth" ? 5 : undefined,
  } : undefined;
  const bulk = kind === "copy" ? m.if(m.i32.ne(dst(), src()), copySpan(m, dst, src, bytes, repeat))
    : m.memory.fill(dst(), get(3), bytes());
  const locals = repeat ? Array(repeat.tile === undefined ? 2 : 3).fill(b.i32) : [];
  m.addFunction(name, b.createType(Array(kind === "copy" ? 3 : 4).fill(b.i32)), b.i32, locals,
    m.if(checked, m.block(null, [bulk, m.i32.const(1)], b.i32), m.i32.const(0)));
  if (helpers.preserveCalls) preserveFunctions(m, [name]);
  helpers.names.set(kind, name);
  return name;
}

/** Replace eligible maps with a bulk operation when input pointers coincide. */
export function bulkEqualInputLoop(m: b.Module, expr: number, binaryMaps: boolean | "terminal", bitwiseMaps: boolean | "tree",
  helpers?: EqualInputBulkHelpers, repeatFunc?: number):
  { condition: number; fast: number; usesHelper: boolean; nested: boolean } | undefined {
  const loop = node<b.LoopInfo>(expr, b.LoopId);
  if (!loop || loop.type !== b.none || !m.hasMemory() ||
      !(m.getFeatures() & b.Features.BulkMemory) ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes) ||
      m.getMemoryInfo().shared) return;
  const header = node<b.BlockInfo>(loop.body, b.BlockId);
  const guard = node<b.IfInfo>(header ? header.children[1] : loop.body, b.IfId);
  if (!guard || guard.ifFalse) return;
  const block = node<b.BlockInfo>(guard.ifTrue, b.BlockId);
  if (!block || block.children.length < 3 || block.children.length > (bitwiseMaps === "tree" ? 7 : 6)) return;
  const store = node<b.StoreInfo>(block.children[0], b.StoreId);
  const jump = node<b.BreakInfo>(block.children.at(-1)!, b.BreakId);
  if (!store || store.bytes !== 16 || store.offset || store.isAtomic ||
      !jump || jump.name !== loop.name || jump.condition || jump.value) return;
  const pair = node<b.BinaryInfo>(store.value, b.BinaryId);
  if (!pair && bitwiseMaps !== "tree") return;
  const get = (index: number) => m.local.get(index, b.i32);
  const int = (value: number) => m.i32.const(value);
  const copyExpr = (expr: number) => m.copyExpression(expr);
  const range = !header && node<b.BinaryInfo>(guard.condition, b.BinaryId);
  const index = range ? local(range.left) : undefined;
  let pointer: (expr: number) => number | undefined;
  let getPointer: (expr: number) => number;
  let remaining: () => number;
  let update: (pointers: Set<number>) => number[] | undefined;
  if (header) {
    if (header.children.length !== 2) return;
    const counter = node<b.LocalSetInfo>(header.children[0], b.LocalSetId);
    const dec = counter && binary(counter.value, b.SubInt32);
    const saved = dec && node<b.LocalSetInfo>(dec.left, b.LocalSetId);
    if (!counter || counter.isTee || !dec || !constant(dec.right, 1) || !saved?.isTee ||
        saved.index === counter.index || local(saved.value) !== counter.index ||
        local(guard.condition) !== saved.index) return;
    pointer = local;
    getPointer = get;
    remaining = () => get(counter.index);
    update = pointers => {
      const pending = new Set(pointers);
      if (pending.has(counter.index) || pending.has(saved.index)) return;
      for (const expr of block.children.slice(1, -1)) {
        const set = node<b.LocalSetInfo>(expr, b.LocalSetId);
        const add = set && binary(set.value, b.AddInt32);
        if (!set || set.isTee || !add || !pending.delete(set.index) ||
            local(add.left) !== set.index || !constant(add.right, 16)) return;
      }
      if (pending.size) return;
      return [
        ...[...pointers].map(i => m.local.set(i, m.i32.add(get(i), bytes()))),
        m.local.set(saved.index, int(0)),
        m.local.set(counter.index, int(-1)),
      ];
    };
  } else {
    if (!range || index === undefined || (range.op !== b.LtUInt32 && range.op !== b.LtSInt32)) return;
    const bound = local(range.right);
    if (bound === index || (bound === undefined && b.getExpressionId(range.right) !== b.ConstId)) return;
    const advance = node<b.LocalSetInfo>(block.children[1], b.LocalSetId);
    const add = advance && binary(advance.value, b.AddInt32);
    if (block.children.length !== 3 || !advance || advance.isTee || advance.index !== index ||
        !add || local(add.left) !== index || !constant(add.right, 1)) return;
    const address = binary(store.ptr, b.AddInt32);
    const offset = address && (node<b.LocalSetInfo>(address.left, b.LocalSetId) ??
      node<b.LocalSetInfo>(address.right, b.LocalSetId));
    if (offset && (!offset.isTee || offset.index === index || offset.index === bound ||
        !recordScale(offset.value, index))) return;
    pointer = expr => {
      if (recordScale(expr, index)) return -1;
      const address = binary(expr, b.AddInt32);
      if (!address) return;
      for (const [base, step] of [[address.left, address.right], [address.right, address.left]]) {
        const source = local(base);
        if (source === undefined || source === index || source === offset?.index) continue;
        if (recordScale(step, index) || offset && (expr === store.ptr
          ? node<b.LocalSetInfo>(step, b.LocalSetId)?.index === offset.index
          : local(step) === offset.index)) return source;
      }
      return undefined;
    };
    const displacement = () => m.i32.shl(get(index), int(4));
    getPointer = base => base === -1 ? displacement() : m.i32.add(get(base), displacement());
    remaining = () => m.i32.sub(copyExpr(range.right), get(index));
    update = () => [
      ...(offset ? [m.local.set(offset.index, m.i32.shl(m.i32.sub(copyExpr(range.right), int(1)), int(4)))] : []),
      m.local.set(index, copyExpr(range.right)),
    ];
  }
  const loadPointer = (expr: number) => {
    const load = node<b.LoadInfo>(expr, b.LoadId);
    return load?.type === b.v128 && load.bytes === 16 && !load.isAtomic && !load.offset
      ? pointer(load.ptr) : undefined;
  };
  const tunedTerminal = binaryMaps === "terminal" &&
    (pair?.op === b.SubVecI16x8 || pair?.op === b.AvgrUVecI8x16 || pair?.op === b.AndNotVec128);
  const operation = pair && (binaryMaps === true || tunedTerminal) ? equalInputOperations.get(pair.op) : undefined;
  const dst = pointer(store.ptr), left = pair && loadPointer(pair.left), right = pair && loadPointer(pair.right);
  const legacyBitwise = pair && bitwiseMaps ? equalBitwiseInputs(store.value, loadPointer, false) : undefined;
  const nestedBitwise = bitwiseMaps === "tree" && !legacyBitwise
    ? equalBitwiseInputs(store.value, loadPointer, true) : undefined;
  const ternary = legacyBitwise ?? nestedBitwise;
  const binaryCase = operation !== undefined && left !== undefined && right !== undefined;
  if (dst === undefined || !binaryCase && !ternary) return;
  const cursors = new Set(ternary ? [dst, ...ternary.inputs] : [dst, left!, right!]);
  const bytes = () => m.i32.shl(remaining(), int(4));
  const updates = update(cursors);
  if (!updates) return;
  const limit = () => m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16));
  const inside = (address: number) => m.i64.le_u(
    m.i64.add(m.i64.extend_u(getPointer(address)), m.i64.extend_u(bytes())), limit(),
  );
  const spanSize = m.i32.and(m.i32.ge_u(remaining(), int(64)), m.i32.lt_u(remaining(), int(0x10000000)));
  const size = header ? spanSize : m.i32.and(copyExpr(guard.condition), spanSize);
  const destination = () => getPointer(dst);
  const forward = (source: number) =>
    copyFitsOrder(m, destination, () => getPointer(source), bytes, repeatFunc !== undefined);
  let repeated: RepeatCopySlots | undefined;
  let copies = 0;
  const copy = (source: number) => {
    const input = () => getPointer(source);
    let repeat: RepeatCopySlots | undefined;
    if (repeatFunc !== undefined) {
      repeated ??= repeatCopySlots(repeatFunc, loop.name);
      repeat = { ...repeated, label: repeated.label + "-" + copies++ };
    }
    return m.if(m.i32.ne(destination(), input()), copySpan(m, destination, input, bytes, repeat));
  };
  const equal = (left: number, right: number) => m.i32.eq(getPointer(left), getPointer(right));
  let condition: number, write: number;
  if (ternary) {
    const matches = ({ left, right }: EqualInputs) => equal(left, right);
    const matched = ternary.alternatives.map(matches).reduce((a, d) => m.i32.or(a, d));
    const safe = [...cursors].map(inside).reduce((a, d) => m.i32.and(a, d));
    const validOrder = (result: EqualInputs["result"]) => typeof result === "number" ? int(1) : forward(result.source);
    const replace = (result: EqualInputs["result"]) => typeof result === "number"
      ? m.memory.fill(getPointer(dst), int(result), bytes()) : copy(result.source);
    const first = ternary.alternatives[0].result;
    const sameResult = nestedBitwise && ternary.alternatives.every(({ result }) =>
      typeof first === "number" ? first === result : typeof result !== "number" && first.source === result.source);
    const forwardOrder = sameResult ? validOrder(first) : ternary.alternatives.reduceRight((otherwise, alternative) =>
      m.if(matches(alternative), validOrder(alternative.result), otherwise), int(0));
    condition = m.if(matched, m.if(size, m.i32.and(safe, forwardOrder), int(0)), int(0));
    write = sameResult ? replace(first) : ternary.alternatives.reduceRight((otherwise, alternative) =>
      m.if(matches(alternative), replace(alternative.result), otherwise), m.nop());
  } else if (helpers) {
    // Keep the uncommon bounds checks and memory operation in a shared
    // helper. The separate-input path only compares the original pointers.
    const isCopy = operation === "copy";
    const helper = equalInputBulkHelper(m, isCopy ? "copy" : "fill", helpers, repeatFunc !== undefined);
    const args = [getPointer(dst), getPointer(left!), bytes()];
    if (!isCopy) args.push(int(operation!));
    condition = m.if(equal(left!, right!), m.if(size, m.call(helper, args, b.i32), int(0)), int(0));
    write = m.nop();
  } else {
    const safe = m.i32.and(inside(dst), inside(left!));
    const valid = operation === "copy" ? m.i32.and(safe, forward(left!)) : safe;
    condition = m.if(equal(left!, right!), m.if(size, valid, int(0)), int(0));
    write = operation === "copy" ? copy(left!) : m.memory.fill(getPointer(dst), int(operation!), bytes());
  }
  const fast = m.block(null, [write, ...updates]);
  return { condition, fast, usesHelper: !!helpers && !ternary, nested: nestedBitwise !== undefined };
}

function recordScale(expr: number, index: number): boolean {
  const op = node<b.BinaryInfo>(expr, b.BinaryId);
  if (!op) return false;
  if (op.op === b.ShlInt32)
    return localIndex(op.left) === index && constant(op.right, 4);
  return op.op === b.MulInt32 &&
    ((localIndex(op.left) === index && constant(op.right, 16)) ||
      (constant(op.left, 16) && localIndex(op.right) === index));
}

// An invariant base plus the induction scaled to the 16-byte record size.
function recordAddress(ptr: number, index: number): boolean {
  const address = binary(ptr, b.AddInt32);
  if (!address) return recordScale(ptr, index);
  const base = localIndex(address.left);
  if (base !== undefined && base !== index) return recordScale(address.right, index);
  const other = localIndex(address.right);
  return other !== undefined && other !== index && recordScale(address.left, index);
}

/** Replace complete, in-bounds private-memory spans. A forward dependency
 * of at least one vector can expand its already initialized prefix. */
export function bulkVectorMemory(
  m: b.Module,
  body: number[],
  strides: Map<number, number>,
  counter: number,
  originalLoop: number,
  range?: Pick<b.BinaryInfo, "op" | "left" | "right">,
  byteIndex = false,
  pattern?: { func?: number; saved: number; repeatFunc?: number; vectorCopyFunc?: number },
): { expression: number; replacesLoop: boolean } | undefined {
  if (
    body.length !== 1 ||
    !(m.getFeatures() & b.Features.BulkMemory) ||
    m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes)
  )
    return undefined;
  const store = b.getExpressionInfo(body[0]) as b.StoreInfo;
  if (
    store.id !== b.StoreId ||
    store.bytes !== 16 ||
    store.offset !== 0 ||
    m.getMemoryInfo().shared
  )
    return undefined;
  const get = (i: number) => m.local.get(i, b.i32);
  const induction = range && localIndex(range.left);
  const indexed =
    !!range &&
    induction !== undefined &&
    strides.size === 1 &&
    strides.get(induction) === 1 &&
    (range.op === b.LtSInt32 || range.op === b.LtUInt32);
  if (
    range &&
    !indexed &&
    (induction === undefined ||
      strides.get(induction) !== 16 ||
      (range.op !== b.LtUInt32 && range.op !== b.LeUInt32))
  )
    return undefined;
  const matches = (ptr: number) => {
    if (byteIndex) {
      if (localIndex(ptr) === induction) return true;
      const add = b.getExpressionInfo(ptr) as b.BinaryInfo;
      if (add.id !== b.BinaryId || add.op !== b.AddInt32) return false;
      const left = localIndex(add.left), right = localIndex(add.right);
      return left !== undefined && right !== undefined && left !== right &&
        (left === induction || right === induction);
    }
    return indexed
      ? recordAddress(ptr, induction!)
      : strides.get(localIndex(ptr) ?? -1) === 16;
  };
  if (!matches(store.ptr)) return undefined;
  const dst = () => m.copyExpression(store.ptr);
  const distance = () =>
    m.i32.sub(m.copyExpression(range!.right), get(induction!));
  // Leave the crossing iteration of a byte range to the original loop.
  const length = indexed
    ? () => m.i32.shl(distance(), m.i32.const(4))
    : range
      ? () => m.i32.and(distance(), m.i32.const(-16))
      : () => m.i32.shl(get(counter), m.i32.const(4));
  const memoryBytes = () =>
    m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16));
  const inBounds = (address: () => number) =>
    m.i64.le_u(
      m.i64.add(m.i64.extend_u(address()), m.i64.extend_u(length())),
      memoryBytes(),
    );
  const value = b.getExpressionInfo(store.value);
  let operation: number,
    patternFill = false,
    valid = inBounds(dst);
  if (value.id === b.LoadId) {
    const load = value as b.LoadInfo;
    const src = () => m.copyExpression(load.ptr);
    if (
      load.bytes !== 16 ||
      load.offset !== 0 ||
      !matches(load.ptr) ||
      (!indexed && !byteIndex &&
        strides.size !==
          (localIndex(load.ptr) === localIndex(store.ptr) ? 1 : 2))
    )
      return undefined;
    const func = pattern?.repeatFunc;
    valid = m.i32.and(
      valid,
      m.i32.and(
        inBounds(src),
        copyFitsOrder(m, dst, src, length, func !== undefined),
      ),
    );
    const label = (b.getExpressionInfo(originalLoop) as b.LoopInfo).name;
    const repeat = func === undefined ? undefined : repeatCopySlots(func, label);
    const width = process.env["AS_SIMD_NATIVE_COPY"];
    const vector = pattern?.vectorCopyFunc !== undefined && (width === "4" || width === "8")
      ? vectorCopy(m, pattern.vectorCopyFunc, label + "-as-simd-vector-copy", dst, src, length, width === "4" ? 4 : 8)
      : undefined;
    operation = copySpan(m, dst, src, length, repeat, vector);
  } else {
    if (strides.size !== 1) return undefined;
    const writes = new Set([...strides.keys(), counter, pattern?.saved ?? -1]);
    const byte = uniformByte(m, store.value, writes);
    if (byte !== undefined) operation = m.memory.fill(dst(), byte, length());
    else if (pattern?.func && invariantPattern(store.value, writes)) {
      patternFill = true;
      const name = (b.getExpressionInfo(originalLoop) as b.LoopInfo).name;
      operation = fillPattern(m, pattern.func, name + "-pattern-fill", dst, length, store.value);
    } else return undefined;
  }
  // Advance the range induction last because the other updates use its old value.
  const pointers = [...strides.keys()].filter((i) => i !== induction);
  if (induction !== undefined) pointers.push(induction);
  const updates = indexed
    ? [m.local.set(induction!, m.copyExpression(range!.right))]
    : pointers.map((i) => m.local.set(i, m.i32.add(get(i), length())));
  if (!range) updates.push(m.local.set(counter, m.i32.const(0)));
  // A byte length of exactly 4 GiB cannot be passed to a memory32 bulk op.
  const minimum = patternFill ? patternFillMinimum : 1024;
  const eligible = indexed
    ? m.i32.and(
        (range!.op === b.LtSInt32 ? m.i32.lt_s : m.i32.lt_u)(
          get(induction!),
          m.copyExpression(range!.right),
        ),
        m.i32.and(
          m.i32.ge_u(distance(), m.i32.const(minimum / 16)),
          m.i32.le_u(distance(), m.i32.const(0x0fffffff)),
        ),
      )
    : range
      ? m.i32.and(
          m.i32.lt_u(get(induction!), m.copyExpression(range.right)),
          m.i32.ge_u(length(), m.i32.const(minimum)),
        )
      : m.i32.and(
          m.i32.ge_u(get(counter), m.i32.const(minimum / 16)),
          m.i32.le_u(get(counter), m.i32.const(0x0fffffff)),
        );
  const fast = m.block(null, [operation, ...updates]);
  // Small indexed loops already have a compact hot path. Delay the span
  // proofs until the size test passes and use the original loop on a miss.
  const replacesLoop =
    byteIndex || (indexed && process.env["AS_SIMD_INDEXED_BULK_UNROLL"] !== "1");
  const expression = replacesLoop
    ? m.if(m.if(eligible, valid, m.i32.const(0)), fast, originalLoop)
    : m.if(m.i32.and(eligible, valid), fast);
  return { expression, replacesLoop };
}


// For an unsigned remaining-byte guard, an initial index beyond the limit
// wraps the subtraction. Retain the original loop on that path.
export function bulkRemainingBytes(
  m: b.Module, expr: number, label: string, body: number, guard: b.BinaryInfo, patternFunc?: number, repeatFunc?: number,
  vectorCopyFunc?: number,
): number | undefined {
  const distance = binary(guard.left, b.SubInt32);
  if (!distance || !constant(guard.right, 16)) return;
  const index = local(distance.right), limit = local(distance.left);
  if (index === undefined || limit === undefined || index === limit) return;
  const block = b.getExpressionInfo(body) as b.BlockInfo;
  if (block.id !== b.BlockId || block.children.length !== 3) return;
  const [store, advance, jump] = block.children;
  const update = b.getExpressionInfo(advance) as b.LocalSetInfo;
  const back = b.getExpressionInfo(jump) as b.BreakInfo;
  if (update.id !== b.LocalSetId || update.isTee || update.index !== index ||
      back.id !== b.BreakId || back.name !== label || back.condition || back.value) return;
  const add = binary(update.value, b.AddInt32);
  if (!add || local(add.left) !== index || !constant(add.right, 16)) return;
  const range = { op: b.LtUInt32, left: distance.right, right: distance.left };
  return bulkVectorMemory(m, [store], new Map([[index, 16]]), -1, expr, range, true,
    { func: patternFunc, saved: -1, repeatFunc, vectorCopyFunc })?.expression;
}
