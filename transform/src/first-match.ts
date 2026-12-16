import b from "assemblyscript/binaryen";
import { packScanNeedles } from "./scan-needles.js";
import { recoverSignThreshold } from "./sign-threshold.js";
import { predicateWidth } from "./threshold-reduction.js";
import { foldThresholdUnion } from "./vector-reduction.js";

function as<T extends b.ExpressionInfo>(
  expr: number,
  id: number,
): T | undefined {
  return expr && b.getExpressionId(expr) === id
    ? (b.getExpressionInfo(expr) as T)
    : undefined;
}

const masks = new Set([
  b.BitmaskVecI8x16,
  b.BitmaskVecI16x8,
  b.BitmaskVecI32x4,
  b.BitmaskVecI64x2,
  b.AnyTrueVec128,
]);
const maskLaneBytes = new Map([[b.BitmaskVecI8x16, 1], [b.BitmaskVecI16x8, 2],
  [b.BitmaskVecI32x4, 4], [b.BitmaskVecI64x2, 8]]);

const vectorBinary = new Set([
  b.SubVecI16x8,
  b.AndVec128,
  b.OrVec128,
  b.XorVec128,
  b.AndNotVec128,
  b.EqVecI8x16,
  b.NeVecI8x16,
  b.LtUVecI8x16,
  b.LtSVecI8x16,
  b.LeUVecI8x16,
  b.LeSVecI8x16,
  b.GtUVecI8x16,
  b.GtSVecI8x16,
  b.GeUVecI8x16,
  b.GeSVecI8x16,
  b.EqVecI16x8,
  b.NeVecI16x8,
  b.LtUVecI16x8,
  b.LtSVecI16x8,
  b.LeUVecI16x8,
  b.LeSVecI16x8,
  b.GtUVecI16x8,
  b.GtSVecI16x8,
  b.GeUVecI16x8,
  b.GeSVecI16x8,
  b.EqVecI32x4,
  b.NeVecI32x4,
  b.EqVecI64x2,
  b.NeVecI64x2,
]);
const extremaBinary = new Set([
  b.AddSatUVecI8x16,
  b.AddSatUVecI16x8,
  b.SubSatUVecI8x16,
  b.SubSatUVecI16x8,
  b.LtUVecI32x4,
  b.LtSVecI32x4,
  b.LeUVecI32x4,
  b.LeSVecI32x4,
  b.GtUVecI32x4,
  b.GtSVecI32x4,
  b.GeUVecI32x4,
  b.GeSVecI32x4,
]);
const vectorUnary = new Set([
  b.NotVec128,
  b.SplatVecI8x16,
  b.SplatVecI16x8,
  b.SplatVecI32x4,
  b.SplatVecI64x2,
]);
const narrowing = new Set([
  b.NarrowSVecI16x8ToVecI8x16,
  b.NarrowUVecI16x8ToVecI8x16,
]);

function scalarReturn(expr: number): boolean {
  if (!expr) return true;
  const n = b.getExpressionInfo(expr);
  if (n.id === b.LocalGetId || n.id === b.ConstId) return true;
  if (n.id === b.CallId) return (n as b.CallInfo).operands.every(scalarReturn);
  if (n.id === b.UnaryId) return scalarReturn((n as b.UnaryInfo).value);
  if (n.id !== b.BinaryId) return false;
  const pair = n as b.BinaryInfo;
  return scalarReturn(pair.left) && scalarReturn(pair.right);
}

// Both "if (found) return" and "if (!found) continue" occur in AS scanners.
function scanBody(work: b.BlockInfo) {
  const [check, second, third] = work.children;
  const branch = as<b.IfInfo>(check, b.IfId);
  if (branch?.ifFalse) return;
  if (
    work.children.length >= 2 &&
    branch &&
    as<b.BinaryInfo>(branch.condition, b.BinaryId)?.op === b.EqInt32
  ) {
    const cont = as<b.BlockInfo>(branch.ifTrue, b.BlockId);
    const zero = as<b.BinaryInfo>(branch.condition, b.BinaryId);
    if (
      cont?.children.length !== 2 ||
      zero?.op !== b.EqInt32 ||
      as<b.ConstInfo>(zero.right, b.ConstId)?.value !== 0
    )
      return;
    return {
      resume: work.children.length > 2 ? branch.ifTrue : 0,
      condition: zero.left,
      hit: work.children.length === 2 ? second : 0,
      exit: undefined,
      advance: cont.children[0],
      again: cont.children[1],
    };
  }
  if (work.children.length !== 3) return;
  const exit = as<b.BreakInfo>(check, b.BreakId);
  if (!branch && (!exit?.condition || exit.value))
    return;
  let condition = branch ? branch.condition : exit!.condition;
  const nonzero = as<b.BinaryInfo>(condition, b.BinaryId);
  if (
    nonzero?.op === b.NeInt32 &&
    as<b.ConstInfo>(nonzero.right, b.ConstId)?.value === 0
  )
    condition = nonzero.left;
  return {
    resume: 0,
    condition,
    hit: branch?.ifTrue ?? 0,
    exit,
    advance: second,
    again: third,
  };
}

/** Skip four predicate-free vectors in a private memory scan. The original
 * loop handles the first nonempty group, the tail, and all trapping ranges. */
export function groupFirstMatch(m: b.Module, expr: number, func: number, armSchedule?: "group" | "probe",
  requestedExtrema?: { mask: "1" | "any"; guarded: boolean; guardedOnly: boolean; only: boolean }): number {
  const loop = as<b.LoopInfo>(expr, b.LoopId);
  if (!loop || loop.type !== b.none) return expr;
  const guard = as<b.IfInfo>(loop.body, b.IfId);
  if (!guard || guard.ifFalse) return expr;
  const bound = as<b.BinaryInfo>(guard.condition, b.BinaryId);
  if (!bound) return expr;
  const reversed = armSchedule && bound.op === b.GeUInt32;
  if (bound.op !== b.LtUInt32 && bound.op !== b.LeUInt32 && !reversed) return expr;
  const cursor = reversed ? bound.right : bound.left;
  const endExpr = reversed ? bound.left : bound.right;
  const window = (armSchedule || process.env["AS_SIMD_WINDOW_SCAN_GROUPS"] === "1") &&
    as<b.BinaryInfo>(cursor, b.BinaryId);
  const remaining = armSchedule && as<b.BinaryInfo>(endExpr, b.BinaryId);
  const limitByDistance = bound.op !== b.LtUInt32 && remaining && remaining.op === b.SubInt32;
  const lookahead = limitByDistance ? as<b.ConstInfo>(cursor, b.ConstId)?.value :
    window && window.op === b.AddInt32 && bound.op !== b.LtUInt32
      ? as<b.ConstInfo>(window.right, b.ConstId)?.value : undefined;
  const windowed = lookahead === 16 || lookahead === 32;
  if (armSchedule && !windowed) return expr;
  const blockBytes = windowed ? lookahead : 16;
  const p = as<b.LocalGetInfo>(
    windowed && limitByDistance ? remaining.right : windowed && window ? window.left : cursor,
    b.LocalGetId,
  )?.index;
  const end = as<b.LocalGetInfo>(windowed && limitByDistance ? remaining.left : endExpr, b.LocalGetId)?.index;
  if (p === undefined || end === undefined || p === end) return expr;

  const work = as<b.BlockInfo>(guard.ifTrue, b.BlockId);
  const body = work && scanBody(work);
  if (!body) return expr;
  if (body.exit && !armSchedule && body.exit.name !== work?.name) return expr;
  const { condition, hit, advance, again } = body;
  const immediate = as<b.ReturnInfo>(hit, b.ReturnId);
  const guardedLayout = immediate && scalarReturn(immediate.value) && !windowed && !body.resume && bound.op === b.LtUInt32;
  const extrema = requestedExtrema?.guardedOnly && !guardedLayout ? undefined : requestedExtrema;
  if (requestedExtrema?.only && !extrema) return expr;
  const jump = as<b.BreakInfo>(again, b.BreakId);
  const step = as<b.LocalSetInfo>(advance, b.LocalSetId);
  if (
    !jump ||
    jump.name !== loop.name ||
    jump.condition ||
    jump.value ||
    !step ||
    step.isTee ||
    step.index !== p
  )
    return expr;
  const add = as<b.BinaryInfo>(step.value, b.BinaryId);
  const stepBytes = add && as<b.ConstInfo>(add.right, b.ConstId)?.value;
  if (
    add?.op !== b.AddInt32 ||
    as<b.LocalGetInfo>(add.left, b.LocalGetId)?.index !== p ||
    stepBytes !== blockBytes
  )
    return expr;

  const saved = as<b.LocalSetInfo>(condition, b.LocalSetId);
  if (saved && (!saved.isTee || saved.index === p || saved.index === end))
    return expr;
  const mask = as<b.UnaryInfo>(saved?.value ?? condition, b.UnaryId);
  if (
    !mask ||
    !masks.has(mask.op) ||
    m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.CustomPageSizes) ||
    m.getMemoryInfo().shared
  )
    return expr;

  // Permit plain vector loads plus nontrapping, side-effect-free vector
  // operations. A use of the induction or saved local outside the address
  // would make the predicate iteration-dependent.
  let loads = 0,
    budget = 40;
  const vectorsPerBlock = blockBytes / 16;
  const loadedOffsets = new Set<number>();
  const readLocals = new Set<number>();
  const writtenLocals = new Set<number>();
  const matchExtrema = extrema !== undefined || process.env["AS_SIMD_GROUP_SCANS"] === "1";
  const acceptsBinary = (op: number) => vectorBinary.has(op) || matchExtrema && extremaBinary.has(op);
  const endRelative = armSchedule && process.env["AS_SIMD_ENGINE"] === "wago";
  const position = endRelative ? raw._BinaryenFunctionAddVar(func, b.i32) : undefined;
  const copy = (e: number, offset: number): number => {
    if (--budget < 0) return 0;
    const n = b.getExpressionInfo(e);
    if (n.id === b.LoadId) {
      const load = n as b.LoadInfo;
      const address = windowed && as<b.BinaryInfo>(load.ptr, b.BinaryId);
      const addend =
        address && address.op === b.AddInt32
          ? as<b.ConstInfo>(address.right, b.ConstId)?.value
          : 0;
      const base =
        address && address.op === b.AddInt32 ? address.left : load.ptr;
      const literal =
        typeof addend === "number" && addend >= 0
          ? (load.offset >>> 0) + addend
          : -1;
      if (
        ++loads > vectorsPerBlock ||
        load.type !== b.v128 ||
        load.bytes !== 16 ||
        literal < 0 ||
        literal > blockBytes - 16 ||
        literal % 16 !== 0 ||
        loadedOffsets.has(literal) ||
        load.isAtomic ||
        as<b.LocalGetInfo>(base, b.LocalGetId)?.index !== p
      )
        return 0;
      loadedOffsets.add(literal);
      const addressExpr = position === undefined ? m.copyExpression(base) :
        m.i32.add(m.copyExpression(base), m.local.get(position, b.i32));
      return m.v128.load(offset + literal, load.align, addressExpr);
    }
    if (n.id === b.LocalSetId) {
      const tee = n as b.LocalSetInfo;
      const packed = windowed && as<b.BinaryInfo>(tee.value, b.BinaryId);
      if (
        !tee.isTee ||
        n.type !== b.v128 ||
        readLocals.has(tee.index) ||
        (b.getExpressionId(tee.value) !== b.LoadId &&
          !(
            packed &&
            (narrowing.has(packed.op) || acceptsBinary(packed.op))
          ))
      )
        return 0;
      writtenLocals.add(tee.index);
      const v = copy(tee.value, offset);
      return v ? m.local.tee(tee.index, v, b.v128) : 0;
    }
    if (n.id === b.ConstId) return m.copyExpression(e);
    if (n.id === b.LocalGetId) {
      const index = (n as b.LocalGetInfo).index;
      readLocals.add(index);
      return index === p || index === saved?.index ? 0 : m.copyExpression(e);
    }
    if (
      n.id === b.GlobalGetId &&
      !b.getGlobalInfo(m.getGlobal((n as b.GlobalGetInfo).name)).mutable
    )
      return m.copyExpression(e);
    if (n.type !== b.v128) return 0;
    if (n.id === b.UnaryId) {
      const u = n as b.UnaryInfo;
      if (!vectorUnary.has(u.op)) return 0;
      const v = copy(u.value, offset);
      return v ? raw._BinaryenUnary(m.ptr, u.op, v) : 0;
    }
    if (n.id !== b.BinaryId) return 0;
    const op = n as b.BinaryInfo;
    if (!acceptsBinary(op.op) && !(windowed && narrowing.has(op.op)))
      return 0;
    const a = copy(op.left, offset),
      c = copy(op.right, offset);
    return a && c ? raw._BinaryenBinary(m.ptr, op.op, a, c) : 0;
  };
  const width = Number(process.env["AS_SIMD_SCAN_GROUP"] ?? (armSchedule && blockBytes === 32 ? 2 : 4));
  const group = width === 2 || width === 8 || width === 16 ? width : 4;
  const span = group * blockBytes;
  const packed =
    !windowed && process.env["AS_SIMD_PACK_SCANS"] !== "0"
      ? packScanNeedles(m, mask, p, group)
      : undefined;
  if (extrema?.only && packed) return expr;
  const scheduleExtrema = !packed && extrema !== undefined;
  const predicate = scheduleExtrema ? recoverSignThreshold(m, mask) || mask.value : mask.value;
  let vectors: number[] = packed?.vectors ?? [];
  if (!packed)
    for (let i = 0; i < group; i++) {
      loads = 0;
      budget = 40;
      readLocals.clear();
      loadedOffsets.clear();
      const v = copy(predicate, i * blockBytes);
      if (!v || loads !== vectorsPerBlock) return expr;
      vectors.push(v);
    }
  while (vectors.length > 1) {
    const pairs = [];
    for (let i = 0; i < vectors.length; i += 2)
      pairs.push(m.v128.or(vectors[i], vectors[i + 1]));
    vectors = pairs;
  }
  const combined = vectors[0];
  const folded = scheduleExtrema ? foldThresholdUnion(m, combined, writtenLocals) : 0;
  if (extrema?.only && !folded) return expr;
  if (extrema?.guardedOnly && !folded) return groupFirstMatch(m, expr, func, armSchedule);
  const union = folded || combined;
  const test = as<b.BinaryInfo>(mask.value, b.BinaryId);
  // Comparison bits repeat in both bytes of each i16 lane. A zero test can
  // use the native byte movemask without compressing its alternating bits.
  const groupMask =
    packed ||
    (mask.op === b.BitmaskVecI16x8 &&
      test &&
      [
        b.EqVecI16x8,
        b.NeVecI16x8,
        b.LtSVecI16x8,
        b.LtUVecI16x8,
        b.LeSVecI16x8,
        b.LeUVecI16x8,
        b.GtSVecI16x8,
        b.GtUVecI16x8,
        b.GeSVecI16x8,
        b.GeUVecI16x8,
      ].includes(test.op))
      ? b.BitmaskVecI8x16
      : mask.op;
  const canTestAny = folded && extrema?.mask === "any" ||
    armSchedule && predicateWidth(mask.value) >= (maskLaneBytes.get(mask.op) ?? 16);
  const noMatch = m.i32.eqz(canTestAny ? m.v128.any_true(union) : raw._BinaryenUnary(m.ptr, groupMask, union));
  const ptr = () => m.local.get(p, b.i32),
    limit = () => m.local.get(end, b.i32);
  const label = loop.name + "-as-simd-scan";
  const updates = [];
  if (position === undefined) updates.push(m.local.set(p, m.i32.add(ptr(), m.i32.const(span))));
  if (packed?.restore) updates.unshift(packed.restore);
  if (saved) updates.push(m.local.set(saved.index, m.i32.const(0)));
  updates.push(position === undefined ? m.br(label) : m.br(label, m.local.tee(position,
    m.i32.add(m.local.get(position, b.i32), m.i32.const(span)), b.i32)));
  const enough = m.i32.le_u(ptr(), m.i32.sub(limit(), m.i32.const(span)));
  const bytes = m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16));
  const valid = m.i32.and(
    m.i32.ge_u(limit(), m.i32.const(span)),
    m.i64.le_u(m.i64.extend_u(limit()), bytes),
  );
  // Preserve the first-block hit path before checking bulk bounds.
  if (folded && guardedLayout && extrema?.guarded) {
    const finish = loop.name + "-as-simd-scan-finished";
    const groupLabel = loop.name + "-as-simd-scan-guarded";
    const stillScanning = () => m.i32.lt_u(ptr(), limit());
    const last = raw._BinaryenFunctionAddVar(func, b.i32);
    // Test the remaining span before reading memory.size. Widen the
    // addition so malformed or wrapping ranges fall through unchanged.
    const ready = m.i64.le_u(m.i64.add(m.i64.extend_u(ptr()), m.i64.const(span)), m.i64.extend_u(limit()));
    const inMemory = m.i64.le_u(m.i64.extend_u(limit()), m.copyExpression(bytes));
    const next = m.local.set(p, m.i32.add(ptr(), m.i32.const(span)));
    const backedge = m.br(groupLabel, m.i32.le_u(ptr(), m.local.get(last, b.i32)));
    const effects = saved ? [next, m.local.set(saved.index, m.i32.const(0)), backedge] : [next, backedge];
    const bulk = m.block(null, [
      m.local.set(last, m.i32.sub(limit(), m.i32.const(span))),
      m.loop(groupLabel, m.if(noMatch, m.block(null, effects))),
    ]);
    return m.block(finish, [
      m.br(finish, m.i32.eqz(stillScanning())),
      m.if(m.copyExpression(condition), m.copyExpression(hit)),
      m.copyExpression(advance),
      m.br(finish, m.i32.eqz(stillScanning())),
      m.if(ready, m.if(inMemory, bulk)),
      expr,
    ]);
  }
  const exit = windowed && as<b.BreakInfo>(hit, b.BreakId);
  const scalarHit = immediate
    ? scalarReturn(immediate.value)
    : !!exit &&
      !exit.condition &&
      exit.name !== loop.name &&
      exit.name !== work?.name &&
      scalarReturn(exit.value);
  const prefix = windowed
    ? Number(process.env["AS_SIMD_WINDOW_SCAN_PREFIX"] ?? 1)
    : 1;
  const entries = [0, 1, 2, 4].includes(prefix) ? prefix : 1;
  const first = scalarHit
    ? Array.from({ length: entries }, () =>
        m.if(
          m.copyExpression(guard.condition),
          m.block(null, [
            m.if(m.copyExpression(condition), m.copyExpression(hit)),
            m.copyExpression(advance),
          ]),
        ),
      )
    : [];
  const groups = position === undefined
    ? m.loop(label, m.if(enough, m.if(noMatch, m.block(null, updates))))
    : m.if(enough, m.block(null, [
      m.local.set(position, m.i32.sub(m.i32.const(0), m.i32.and(m.i32.sub(limit(), ptr()), m.i32.const(-span)))),
      m.local.set(p, m.i32.sub(ptr(), m.local.get(position, b.i32))),
      m.loop(label, m.if(noMatch, m.block(null, updates))),
      m.local.set(p, m.i32.add(ptr(), m.local.get(position, b.i32))),
    ]));
  const bulk = m.if(valid, groups);
  if (armSchedule === "probe") {
    // The first source iteration decides whether this call needs the bulk
    // path. On a hit keep the exact predicate and its saved locals, and
    // leave just as the source loop would have done.
    const found = body.exit ?? as<b.BreakInfo>(hit, b.BreakId);
    const finished = loop.name + "-as-simd-scan-finished";
    const terminal = found && !found.value && (body.exit || !found.condition);
    const hitsWorkEnd = terminal && found.name === work?.name;
    const externalExit = terminal && found.name !== loop.name && !hitsWorkEnd;
    if (body.resume || (!immediate && !hitsWorkEnd && !externalExit)) return expr;
    const onHit = hitsWorkEnd ? m.br(finished) : body.exit && externalExit ? m.br(found.name) : m.copyExpression(hit);
    const probe = () => m.if(m.copyExpression(guard.condition), m.block(null, [
      m.if(m.copyExpression(condition), m.copyExpression(onHit)),
      m.copyExpression(advance),
    ]), m.br(finished));
    return m.block(finished, [...Array.from({ length: Math.max(1, entries) }, probe), bulk, expr]);
  }
  if (body.resume) {
    // A hit can update the pointer and resume scanning (for example after an
    // escape). Re-enter the bulk path only after the next ordinary clean block.
    raw._BinaryenBlockSetChildAt(body.resume, 1, m.block(null, [bulk, again]));
    return m.block(null, [expr]);
  }
  return m.block(null, [...first, bulk, expr]);
}

const raw = b as unknown as {
  _BinaryenFunctionAddVar(func: number, type: number): number;
  _BinaryenBlockSetChildAt(expr: number, index: number, child: number): void;
  _BinaryenUnary(module: number, op: number, a: number): number;
  _BinaryenBinary(module: number, op: number, a: number, c: number): number;
};
