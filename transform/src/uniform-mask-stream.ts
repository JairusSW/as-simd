import b from "assemblyscript/binaryen";
import { binary, constant, local } from "./byte-loop.js";
import { preserveFunctions } from "./no-inline.js";

type UniformByte = 0 | 255;
type RunAction = { fill: UniformByte } | { source: number };
type Run = { byte: UniformByte; action: RunAction };
type Input = { cursor: number; align: number };
type Mode = "simd" | "mixed" | "outline" | "gate" | "either" | "absorbing" | "split" | "tuned" |
  "fill-dispatch" | "fill-split" | "equal-residual";
type Probe = { cursor: number; byte: UniformByte | "both"; scan: number; compare?: number };

const intersection = new Set([b.AndVec128, b.MinUVecI8x16, b.MinUVecI16x8, b.MinUVecI32x4]);
const union = new Set([b.OrVec128, b.MaxUVecI8x16, b.MaxUVecI16x8, b.MaxUVecI32x4]);
const product = new Set([b.MulVecI16x8, b.MulVecI32x4, b.MulVecI64x2]);
const residual = new Set([b.XorVec128, b.SubVecI8x16, b.SubVecI16x8, b.SubVecI32x4, b.SubVecI64x2,
  b.SubSatSVecI8x16, b.SubSatSVecI16x8, b.SubSatUVecI8x16, b.SubSatUVecI16x8]);

const raw = b as unknown as {
  _BinaryenFunctionAddVar(func: number, type: number): number;
  _BinaryenFunctionSetBody(func: number, body: number): void;
  _BinaryenBinary(module: number, op: number, left: number, right: number): number;
};

function input(expr: number): Input | undefined {
  if (b.getExpressionId(expr) !== b.LoadId) return;
  const { ptr, type, bytes, offset, isAtomic, align } = b.getExpressionInfo(expr) as b.LoadInfo;
  if (type !== b.v128 || bytes !== 16 || offset || isAtomic) return;
  const cursor = local(ptr);
  return cursor === undefined ? undefined : { cursor, align };
}

function maskMap(value: number, equal: boolean) {
  const id = b.getExpressionId(value);
  if (id === b.SIMDTernaryId) {
    if (equal) return;
    const { op, a, b: rhs, c } = b.getExpressionInfo(value) as b.SIMDTernaryInfo;
    if (op !== b.BitselectVec128) return;
    const left = input(a), right = input(rhs), mask = input(c);
    if (!left || !right || !mask) return;
    const runs: Run[] = [{ byte: 0, action: { source: right.cursor } }, { byte: 255, action: { source: left.cursor } }];
    return { op, left, right, mask, runs };
  }
  if (id !== b.BinaryId) return;
  const { op, left: a, right: maskExpr } = b.getExpressionInfo(value) as b.BinaryInfo;
  const left = input(a), mask = input(maskExpr);
  if (!left || !mask) return;
  const copy = { source: left.cursor };
  let runs: Run[];
  if (equal) {
    if (!residual.has(op)) return;
    runs = [{ byte: 0, action: { fill: 0 } }];
  } else if (intersection.has(op)) runs = [{ byte: 0, action: { fill: 0 } }, { byte: 255, action: copy }];
  else if (union.has(op)) runs = [{ byte: 0, action: copy }, { byte: 255, action: { fill: 255 } }];
  else if (op === b.AndNotVec128) runs = [{ byte: 0, action: copy }, { byte: 255, action: { fill: 0 } }];
  else if (product.has(op)) runs = [{ byte: 0, action: { fill: 0 } }];
  else return;
  return { op, left, right: undefined, mask, runs };
}

/** A complete-span guard lets uniform masks replace a map with a fill or
 * copy, including the original input reads that the shortcut bypasses. */
export function uniformMaskRuns(m: b.Module, func: number, body: number[], count: number, saved: number,
  label: string, mode: Mode): number {
  if (!m.hasMemory() || !(m.getFeatures() & b.Features.BulkMemory) || m.getMemoryInfo().shared ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes) ||
      body.length < 4 || b.getExpressionId(body[0]) !== b.StoreId) return 0;
  const store = b.getExpressionInfo(body[0]) as b.StoreInfo;
  const dst = local(store.ptr);
  if (dst === undefined || store.bytes !== 16 || store.offset || store.isAtomic || b.getExpressionType(store.value) !== b.v128)
    return 0;
  const equal = mode === "equal-residual";
  const map = maskMap(store.value, equal);
  if (!map) return 0;
  const { op, left, right, mask } = map;
  const tuned = mode === "tuned";
  const dispatch = mode === "fill-dispatch" || mode === "fill-split" || equal;
  const fills = map.runs.filter(run => "fill" in run.action);
  const runs = dispatch ? fills : map.runs;
  if (!runs.length) return 0;
  if (tuned && !right && op !== b.AndVec128 && op !== b.MinUVecI8x16 && op !== b.MulVecI16x8)
    return 0;
  const cursors = [dst, left.cursor, mask.cursor, ...(right ? [right.cursor] : [])];
  const pending = new Set(cursors);
  if (cursors.length !== pending.size || body.length !== cursors.length + 1 || pending.has(count) || pending.has(saved))
    return 0;
  // The isolated continuation receives the updated parameters. It starts
  // with fresh non-parameter locals, just as the original entry loop did.
  if (mode === "split") {
    const parameters = b.expandType(b.getFunctionInfo(func).params).length;
    if (count >= parameters || cursors.some(cursor => cursor >= parameters)) return 0;
  }
  for (const expr of body.slice(1)) {
    if (b.getExpressionId(expr) !== b.LocalSetId) return 0;
    const set = b.getExpressionInfo(expr) as b.LocalSetInfo;
    const add = binary(set.value, b.AddInt32);
    if (set.isTee || !add || local(add.left) !== set.index || !constant(add.right, 16) ||
        !pending.delete(set.index)) return 0;
  }

  const absorbing = !equal && (dispatch || mode === "absorbing" || mode === "split" || tuned && !right);
  const gated = equal || mode === "gate" || mode === "either" || absorbing;
  const reversible = mode === "either" && !right && op !== b.AndNotVec128;
  if (mode !== "outline" && !tuned && !gated)
    return emitRuns(m, func, label, count, cursors, dst, store.align, map, mode === "mixed");

  // Keep the cold scanner out of the dense function. The helper owns only
  // copies of the cursors and reports progress so any tail still runs in
  // the original caller with its live locals.
  const i = m.i32;
  const get = (index: number) => m.local.get(index, b.i32);
  const functionName = b.getFunctionInfo(func).name;
  const argument = cursors.length;
  const makeScanner = (name: string, selectedRuns: Run[], reverse = false) => {
    const fullName = functionName + "." + name;
    let helperName = fullName;
    for (let suffix = 2; m.getFunction(helperName); suffix++) helperName = fullName + "." + suffix;
    const cursorSlots = cursors.map((_, index) => index);
    const remap = (source: Input) => ({
      cursor: cursors.indexOf(source.cursor),
      align: reversible || reverse ? Math.min(left.align, mask.align) : source.align,
    });
    const helperMap = {
      op,
      left: remap(left),
      right: right && remap(right),
      mask: remap(mask),
      runs: selectedRuns.map(({ byte, action }): Run => ({
        byte,
        action: "source" in action ? { source: cursors.indexOf(action.source) } : action,
      })),
    };
    const helper = m.addFunction(helperName, b.createType(Array(argument + 1).fill(b.i32)), b.i32, [], i.const(0));
    const remaining = raw._BinaryenFunctionAddVar(helper, b.i32);
    raw._BinaryenFunctionSetBody(helper, m.block(null, [
      m.local.set(remaining, get(argument)),
      emitRuns(m, helper, name, remaining, cursorSlots, 0, store.align, helperMap, false, reverse, dispatch, equal),
      i.sub(get(argument), get(remaining)),
    ], b.i32));
    return (inputs: number[], blocks = count) => m.call(helperName, [...inputs.map(get), get(blocks)], b.i32);
  };
  const call = makeScanner(label, runs);
  const reverse = op === b.AndNotVec128;
  const alternateRuns: Run[] = reverse ? [{ byte: 0, action: { fill: 0 } }] : fills;
  const other = absorbing && !right && alternateRuns.length
    ? makeScanner(label + "-absorb", alternateRuns, reverse) : undefined;

  if (dispatch) {
    // Complete the entire map in the cold path, including its final
    // vectors. The original function has no cursor updates on the
    // failed-dispatch path and can retain its dense register layout.
    const name = functionName + "." + label + "-dispatch";
    const attempt = m.addFunction(name, b.createType([b.i32, b.i32, b.i32, b.i32]), b.i32, [], i.const(0));
    raw._BinaryenFunctionSetBody(attempt, probeRuns(m, attempt, 3,
      { cursor: 2, byte: runs[0].byte, scan: call([0, 1, 2], 3), compare: equal ? 1 : undefined },
      other && { cursor: 1, byte: alternateRuns[0].byte, scan: other([0, 2, 1], 3) }));
    preserveFunctions(m, [name]);
    return m.if(i.ge_u(get(count), i.const(65536)), m.if(
      m.call(name, [...cursors.map(get), get(count)], b.i32), m.return()));
  }

  const progress = raw._BinaryenFunctionAddVar(func, b.i32);
  // The tuned schedule was qualified on 1 MiB buffers. Retain the
  // existing short-buffer path, which is more sensitive to call overhead.
  const minimum = tuned ? 65536 : 1024;
  const byte = runs.length === 2 ? "both" : runs[0].byte;
  const main = { cursor: mask.cursor, byte, scan: call(cursors) } as const;
  const swapped = [dst, mask.cursor, left.cursor];
  let alternate: Probe | undefined;
  if (reversible) alternate = { cursor: left.cursor, byte, scan: call(swapped) };
  // AND-NOT's left zero absorbs the inverted right input; its helper
  // reverses the dense computation after the operands swap.
  if (other) alternate = { cursor: left.cursor, byte: alternateRuns[0].byte, scan: other(swapped) };
  const scan = gated ? probeRuns(m, func, count, main, alternate) : main.scan;
  return m.if(i.ge_u(get(count), i.const(minimum)), m.if(
    m.local.tee(progress, scan, b.i32),
    m.block(null, [
      ...cursors.map(cursor => m.local.set(cursor, i.add(get(cursor), i.shl(get(progress), i.const(4))))),
      m.local.set(count, i.sub(get(count), get(progress))),
    ]),
  ));
}

/** Keep dense input out of the scanner entirely. The scalar admission
 * test can give false positives; the helper still checks each full
 * group and proves all aliases and spans before writing any output. */
function probeRuns(m: b.Module, func: number, count: number, main: Probe, alternate?: Probe): number {
  const i = m.i32, l = m.i64;
  const get = (index: number) => m.local.get(index, b.i32);
  const extent = raw._BinaryenFunctionAddVar(func, b.i64);
  const bytes = raw._BinaryenFunctionAddVar(func, b.i64);
  const step = raw._BinaryenFunctionAddVar(func, b.i32);
  const probes = ({ cursor, byte, compare }: Probe) => {
    const safeSpan = (slot: number) => l.le_u(
      l.add(l.extend_u(get(slot)), m.local.get(bytes, b.i64)), m.local.get(extent, b.i64));
    const safe = compare === undefined ? safeSpan(cursor) : i.and(safeSpan(cursor), safeSpan(compare));
    const probe = (quarter: number) => {
      const address = (slot: number) => quarter === 0 ? get(slot) :
        i.add(get(slot), quarter === 1 ? get(step) : i.mul(get(step), i.const(quarter)));
      const word = l.load(0, 1, address(cursor));
      if (compare !== undefined) return l.eq(word, l.load(0, 1, address(compare)));
      // Adding one wraps all ones to zero and maps all zeros to one.
      if (byte === "both") return l.lt_u(l.add(word, l.const(1)), l.const(2));
      return byte === 255 ? l.eq(word, l.const(-1n)) : l.eqz(word);
    };
    const hot = [0, 1, 2, 3].map(probe).reduce((a, b) => m.if(a, i.const(1), b));
    return m.if(safe, hot, i.const(0));
  };
  const fallback = alternate ? m.if(probes(alternate), alternate.scan, i.const(0)) : i.const(0);
  return m.if(i.lt_u(get(count), i.const(0x10000000)), m.block(null, [
    m.local.set(extent, l.shl(l.extend_u(m.memory.size()), l.const(16))),
    m.local.set(bytes, l.shl(l.extend_u(get(count)), l.const(4))),
    m.local.set(step, i.shl(i.and(i.shr_u(get(count), i.const(2)), i.const(-8)), i.const(4))),
    m.if(probes(main), main.scan, fallback),
  ], b.i32), i.const(0));
}

function emitRuns(m: b.Module, func: number, label: string, count: number, cursors: number[],
  dst: number, align: number, map: NonNullable<ReturnType<typeof maskMap>>, mixed: boolean, reverse = false,
  complete = false, equal = false): number {
  const { op, left, right, mask, runs } = map;
  const i = m.i32, l = m.i64;
  const get = (index: number) => m.local.get(index, b.i32);
  const wide = (index: number) => l.extend_u(get(index));
  const span = raw._BinaryenFunctionAddVar(func, b.i64);
  const limit = raw._BinaryenFunctionAddVar(func, b.i64);
  const end = (index: number) => l.add(wide(index), m.local.get(span, b.i64));
  const inside = (index: number) => l.le_u(end(index), m.local.get(limit, b.i64));
  const wholeOrDisjoint = (index: number) => i.or(i.eq(get(dst), get(index)),
    i.or(l.le_u(end(dst), wide(index)), l.le_u(end(index), wide(dst))));
  let valid = inside(dst);
  for (const index of cursors.slice(1)) valid = i.and(valid, i.and(inside(index), wholeOrDisjoint(index)));

  const width = 8;
  const tested = raw._BinaryenFunctionAddVar(func, b.i32);
  const budget = raw._BinaryenFunctionAddVar(func, b.i32);
  const first = raw._BinaryenFunctionAddVar(func, b.i64);
  const index = raw._BinaryenFunctionAddVar(func, b.i32);
  const bytes = (blocks: number) => i.shl(blocks, i.const(4));
  const address = (cursor = mask.cursor) => i.add(get(cursor), bytes(get(tested)));
  const enough = () => i.ge_u(get(count), i.const(width));
  const advance = (blocks: () => number) => [
    ...cursors.map(cursor => m.local.set(cursor, i.add(get(cursor), bytes(blocks())))),
    m.local.set(count, i.sub(get(count), blocks())),
  ];
  const all = (byte: UniformByte, at: () => number) => {
    const vectors = mixed ? 4 : width;
    const partial = Array.from({ length: vectors }, (_, j) => m.v128.load(j * 16, 1, at()))
      .reduce(byte ? m.v128.and : m.v128.or);
    const matches = i.eqz(m.v128.any_true(byte ? m.v128.not(partial) : partial));
    if (!mixed) return matches;
    const words = Array.from({ length: (width - vectors) * 2 }, (_, j) =>
      l.load(vectors * 16 + j * 8, 1, at())).reduce(byte ? l.and : l.or);
    return i.and(matches, l.eq(words, l.const(byte ? -1n : 0n)));
  };
  const allMatch = (otherAddress: () => number, maskAddress: () => number) => {
    // Use SIMD for the entire admitted tile. The scalar caller probes
    // only sample words, so each skipped byte must still be compared.
    const differences = Array.from({ length: width }, (_, j) =>
      m.v128.xor(m.v128.load(j * 16, 1, otherAddress()), m.v128.load(j * 16, 1, maskAddress())));
    for (let stride = width >> 1; stride; stride >>= 1) {
      for (let j = 0; j < stride; j++) differences[j] = m.v128.or(differences[j], differences[j + stride]);
    }
    return i.eqz(m.v128.any_true(differences[0]));
  };

  const exit = label + "-done", admitted = label + "-admit", sample = label + "-sample";
  const peek = (at: number, other?: number) => {
    const word = l.load(0, 1, at);
    return m.local.set(first, other === undefined ? word : l.xor(word, l.load(0, 1, other)));
  };
  const matchesFirst = (byte: UniformByte) => l.eq(m.local.get(first, b.i64), l.const(byte ? -1n : 0n));
  const tryRun = ({ byte, action }: Run) => {
    const scan = label + "-scan-" + byte, endRun = scan + "-end";
    const copy = "source" in action
      ? m.if(i.ne(get(dst), get(action.source)), m.memory.copy(get(dst), get(action.source), bytes(get(tested))))
      : m.memory.fill(get(dst), i.const(action.fill), bytes(get(tested)));
    return m.if(matchesFirst(byte), m.block(null, [
      m.local.set(tested, i.const(0)),
      m.block(endRun, [m.loop(scan, m.block(null, [
        m.br(endRun, i.lt_u(i.sub(get(count), get(tested)), i.const(width))),
        m.br(endRun, i.eqz(equal ? allMatch(() => address(left.cursor), address) : all(byte, address))),
        m.local.set(tested, i.add(get(tested), i.const(width))),
        m.br(scan),
      ]))]),
      m.if(get(tested), m.block(null, [
        copy, ...advance(() => get(tested)),
        m.br(exit, i.eqz(enough())),
        m.br(label),
      ])),
    ]));
  };
  const readAt = (source: Input, offset: number) => m.v128.load(offset, source.align, get(source.cursor));
  const storeVector = (offset: number) => {
    const a = readAt(left, offset), gate = readAt(mask, offset);
    const value = right ? m.v128.bitselect(a, readAt(right, offset), gate) :
      raw._BinaryenBinary(m.ptr, op, reverse ? gate : a, reverse ? a : gate);
    return m.v128.store(offset, align, get(dst), value);
  };
  const update = Array.from({ length: width }, (_, j) => storeVector(j * 16));
  const dense = label + "-dense";

  // A few probes admit the alternate schedule. Only scans of the whole
  // group authorize an omitted load, a fill, or a copy.
  const sampleAt = (cursor = mask.cursor) => i.add(get(cursor), bytes(get(index)));
  const step = raw._BinaryenFunctionAddVar(func, b.i32);
  const run = m.block(exit, [
    m.local.set(step, i.and(i.shr_u(get(count), i.const(2)), i.const(-width))),
    m.local.set(index, i.const(0)),
    m.block(admitted, [m.loop(sample, m.block(null, [
      peek(sampleAt(), equal ? sampleAt(left.cursor) : undefined),
      ...runs.map(({ byte }) => m.br(admitted, m.if(matchesFirst(byte),
        equal ? allMatch(() => sampleAt(left.cursor), sampleAt) : all(byte, sampleAt), i.const(0)))),
      m.br(sample, i.lt_u(m.local.tee(index, i.add(get(index), get(step)), b.i32), i.shl(get(step), i.const(2)))),
    ]))]),
    m.br(exit, i.eq(get(index), i.shl(get(step), i.const(2)))),
    m.loop(label, m.block(null, [
      peek(get(mask.cursor), equal ? get(left.cursor) : undefined),
      ...runs.map(tryRun),
      m.local.set(budget, i.const(16)),
      m.loop(dense, m.block(null, [
        ...update, ...advance(() => i.const(width)),
        m.br(exit, i.eqz(enough())),
        m.br(dense, m.local.tee(budget, i.sub(get(budget), i.const(1)), b.i32)),
      ])),
      m.br(label),
    ])),
  ]);
  const eligible = i.and(i.ge_u(get(count), i.const(1024)), i.lt_u(get(count), i.const(0x10000000)));
  const tail = label + "-tail";
  return m.if(eligible, m.block(null, [
    m.local.set(span, l.shl(wide(count), l.const(4))),
    m.local.set(limit, l.shl(l.extend_u(m.memory.size()), l.const(16))),
    m.if(valid, complete ? m.block(null, [
      run,
      // The scanner enters with at least 1024 blocks. A smaller count
      // here means it was admitted and only a partial tile remains.
      m.if(i.lt_u(i.sub(get(count), i.const(1)), i.const(width - 1)),
        m.loop(tail, m.block(null, [storeVector(0), ...advance(() => i.const(1)), m.br(tail, get(count))]))),
    ]) : run),
  ]));
}
