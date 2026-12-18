import b from "assemblyscript/binaryen";
import { inlineCtz } from "./word-ctz.js";

const raw = b as unknown as {
  _BinaryenFunctionAddVar(f: number, type: number): number;
  _BinaryenBreakSetValue(e: number, child: number): void;
  _BinaryenBreakSetCondition(e: number, child: number): void;
  _BinaryenSelectSetCondition(e: number, child: number): void;
  _BinaryenIfSetCondition(e: number, child: number): void;
  _BinaryenIfSetIfTrue(e: number, child: number): void;
  _BinaryenLocalSetSetValue(e: number, child: number): void;
  _BinaryenUnarySetValue(e: number, child: number): void;
  _BinaryenBinarySetLeft(e: number, child: number): void;
  _BinaryenBinarySetRight(e: number, child: number): void;
  _BinaryenReturnSetValue(e: number, child: number): void;
  _BinaryenBlockSetChildAt(e: number, index: number, child: number): void;
};
const predicates = new Map<number, number>();
for (const [type, width] of [
  ["I8x16", 8],
  ["I16x8", 16],
  ["I32x4", 32],
  ["I64x2", 64],
  ["F32x4", 32],
  ["F64x2", 64],
] as const) {
  for (const op of ["Eq", "Ne"] as const)
    predicates.set(b[`${op}Vec${type}`], width);
  for (const op of ["Lt", "Gt", "Le", "Ge"] as const) {
    if (type === "F32x4" || type === "F64x2")
      predicates.set(b[`${op}Vec${type}`], width);
    else {
      predicates.set(b[`${op}SVec${type}`], width);
      if (type !== "I64x2") predicates.set(b[`${op}UVec${type}`], width);
    }
  }
}

function uniformBits(expr: number, depth = 0): number {
  const v = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (v.id !== b.BinaryId || depth > 12) return 0;
  if ([b.AndVec128, b.OrVec128, b.XorVec128, b.AndNotVec128].includes(v.op))
    return Math.min(
      uniformBits(v.left, depth + 1),
      uniformBits(v.right, depth + 1),
    );
  return predicates.get(v.op) ?? 0;
}

const widths = new Map([
  [b.BitmaskVecI8x16, 8],
  [b.BitmaskVecI16x8, 16],
  [b.BitmaskVecI32x4, 32],
  [b.BitmaskVecI64x2, 64],
]);
function packedLaneIndex(m: b.Module, vector: number, width: number, leadingCountFunction = 0): number {
  const zero = m.v128.const(Array(16).fill(0));
  let compact;
  if (width === 8) {
    // Arithmetic shift maps each pair to 0, 15, -16 or -1. The
    // narrowed byte retains one nibble per original byte lane.
    const pairs = m.i16x8.shr_s(vector, m.i32.const(4));
    compact = m.i8x16.narrow_i16x8_s(pairs, zero);
  } else {
    compact = width === 16 ? m.i8x16.narrow_i16x8_s(vector, zero) :
      m.i16x8.narrow_i32x4_s(vector, zero);
  }
  const word = m.i64x2.extract_lane(compact, 0);
  const position = leadingCountFunction ? inlineCtz(m, leadingCountFunction, word, 64) : m.i64.ctz(word);
  return m.i32.shr_u(m.i32.wrap(position), m.i32.const(Math.log2(width) - 1));
}

type Setter = (child: number) => void;
export type FirstLaneSchedule = "branch" | "packed";
type MaskUse = { width: number; set: Setter; ctz?: Setter; rawWidth?: number };

const nonzeroComparisons = [
  [8, b.EqVecI8x16, b.NeVecI8x16],
  [16, b.EqVecI16x8, b.NeVecI16x8],
  [32, b.EqVecI32x4, b.NeVecI32x4],
  [64, b.EqVecI64x2, b.NeVecI64x2],
] as const;

function rawNonzeroMask(expr: number, vector: number): { width: number; rawWidth: number } | undefined {
  const invert = b.getExpressionInfo(expr) as b.BinaryInfo;
  const inverted = invert.id === b.BinaryId && invert.op === b.XorInt32;
  if (inverted) {
    const isAllOnes = (value: number) => {
      const n = b.getExpressionInfo(value) as b.ConstInfo;
      return n.id === b.ConstId && n.value === -1;
    };
    if (isAllOnes(invert.right)) expr = invert.left;
    else if (isAllOnes(invert.left)) expr = invert.right;
    else return;
  }
  const mask = b.getExpressionInfo(expr) as b.UnaryInfo;
  const width = mask.id === b.UnaryId && widths.get(mask.op);
  if (!width) return;
  const compare = b.getExpressionInfo(mask.value) as b.BinaryInfo;
  if (compare.id !== b.BinaryId) return;
  const rawWidth = nonzeroComparisons.find(([, eq, ne]) => compare.op === (inverted ? eq : ne))?.[0];
  if (rawWidth === undefined || width > rawWidth) return;
  const isInput = (value: number) => {
    const n = b.getExpressionInfo(value) as b.LocalGetInfo;
    return n.id === b.LocalGetId && n.index === vector;
  };
  const isZero = (value: number) => {
    const n = b.getExpressionInfo(value);
    if (n.id === b.ConstId) {
      const lanes = (n as b.ConstInfo).value;
      return Array.isArray(lanes) && lanes.every(lane => lane === 0);
    }
    const splat = n as b.UnaryInfo;
    if (splat.id !== b.UnaryId ||
        ![b.SplatVecI8x16, b.SplatVecI16x8, b.SplatVecI32x4, b.SplatVecI64x2].includes(splat.op)) return false;
    const scalar = b.getExpressionInfo(splat.value) as b.ConstInfo;
    return scalar.id === b.ConstId && (scalar.value === 0 || (scalar.value as unknown) === 0n);
  };
  if ((isInput(compare.left) && isZero(compare.right)) ||
      (isInput(compare.right) && isZero(compare.left))) return { width, rawWidth };
  return undefined;
}

// Follow only the first evaluation path. Crossing another assignment or any
// opaque expression would require a fresh reaching-definition proof.
function firstMask(
  expr: number,
  vector: number,
  inspectRaw: boolean,
  set: Setter,
): MaskUse | undefined {
  if (!expr) return;
  const n = b.getExpressionInfo(expr);
  switch (n.id) {
    case b.BlockId:
      return firstMask((n as b.BlockInfo).children[0], vector, inspectRaw, (x) =>
        raw._BinaryenBlockSetChildAt(expr, 0, x),
      );
    case b.IfId: {
      const branch = n as b.IfInfo;
      const check = b.getExpressionInfo(branch.condition) as b.BinaryInfo;
      const safeOperand = (x: number) => [b.LocalGetId, b.ConstId].includes(b.getExpressionId(x));
      if (!inspectRaw || branch.ifFalse || check.id !== b.BinaryId || check.op !== b.LeUInt32 ||
          !safeOperand(check.left) || !safeOperand(check.right)) return;
      // A range check does not change the vector's reaching definition.
      return firstMask(branch.ifTrue, vector, inspectRaw, x => raw._BinaryenIfSetIfTrue(expr, x));
    }
    case b.BreakId:
      return firstMask((n as b.BreakInfo).value, vector, inspectRaw, (x) =>
        raw._BinaryenBreakSetValue(expr, x),
      );
    case b.ReturnId:
      return firstMask((n as b.ReturnInfo).value, vector, inspectRaw, (x) =>
        raw._BinaryenReturnSetValue(expr, x),
      );
    case b.LocalSetId:
      return firstMask((n as b.LocalSetInfo).value, vector, inspectRaw, (x) =>
        raw._BinaryenLocalSetSetValue(expr, x),
      );
    case b.BinaryId: {
      const p = n as b.BinaryInfo;
      const left = b.getExpressionId(p.left);
      if (left === b.ConstId || left === b.LocalGetId)
        return firstMask(p.right, vector, inspectRaw, (x) =>
          raw._BinaryenBinarySetRight(expr, x),
        );
      return firstMask(p.left, vector, inspectRaw, (x) =>
        raw._BinaryenBinarySetLeft(expr, x),
      );
    }
    case b.UnaryId: {
      const p = n as b.UnaryInfo;
      if (inspectRaw && p.op === b.CtzInt32) {
        const raw = rawNonzeroMask(p.value, vector);
        if (raw) return { ...raw, set, ctz: set };
      }
      const width = widths.get(p.op);
      if (!width) {
        const inner = firstMask(p.value, vector, inspectRaw, (x) =>
          raw._BinaryenUnarySetValue(expr, x),
        );
        const child = b.getExpressionInfo(p.value) as b.UnaryInfo;
        if (inner && p.op === b.CtzInt32 && child.id === b.UnaryId && widths.has(child.op))
          inner.ctz = set;
        return inner;
      }
      const local = b.getExpressionInfo(p.value) as b.LocalGetInfo;
      return local.id === b.LocalGetId && local.index === vector
        ? { width, set }
        : undefined;
    }
  }
  return undefined;
}

export function shareBranchMask(
  m: b.Module,
  expr: number,
  func: number,
  previous = 0,
  firstLane?: FirstLaneSchedule,
): boolean {
  const branch = b.getExpressionInfo(expr) as b.IfInfo;
  if (branch.id !== b.IfId) return false;
  const test = b.getExpressionInfo(branch.condition) as b.UnaryInfo;
  if (test.id !== b.UnaryId || test.op !== b.AnyTrueVec128) return false;
  const read = b.getExpressionInfo(test.value);
  const adjacent = read.id === b.LocalGetId && previous;
  if (!adjacent && read.id !== b.LocalSetId) return false;
  const def = (
    adjacent ? b.getExpressionInfo(previous) : read
  ) as b.LocalSetInfo;
  if (
    def.id !== b.LocalSetId ||
    (adjacent && def.index !== (read as b.LocalGetInfo).index)
  )
    return false;
  const use = firstMask(branch.ifTrue, def.index, firstLane === "branch", (x) =>
    raw._BinaryenIfSetIfTrue(expr, x),
  );
  if (!use || (use.rawWidth === undefined && uniformBits(def.value) < use.width)) return false;
  if (firstLane && use.ctz && (use.width <= 32 || use.rawWidth !== undefined)) {
    const vector = () => m.local.get(def.index, b.v128);
    if (firstLane === "packed") {
      use.ctz(packedLaneIndex(m, vector(), use.width));
      return true;
    }
    const slot = raw._BinaryenFunctionAddVar(func, b.i64);
    const low = () => m.local.get(slot, b.i64);
    const readLane = (lane: number) => m.i64x2.extract_lane(vector(), lane);
    const first = m.i64.ctz(low());
    const second = m.i64.add(m.i64.const(64), m.i64.ctz(readLane(1)));
    // The true arm guarantees a nonzero lane. For a raw vector, first
    // round the bit index down to its comparison lane, then scale to
    // the mask's lane spacing when it represents that lane repeatedly.
    const position = m.if(m.i64.eqz(m.local.tee(slot, readLane(0), b.i64)), second, first);
    const laneWidth = use.rawWidth ?? use.width;
    const lane = m.i32.shr_u(m.i32.wrap(position), m.i32.const(Math.log2(laneWidth)));
    use.ctz(laneWidth === use.width ? lane : m.i32.shl(lane, m.i32.const(Math.log2(laneWidth / use.width))));
    return true;
  }
  if (firstLane) return false;
  const slot = raw._BinaryenFunctionAddVar(func, b.i32);
  const mask =
    use.width === 8
      ? m.i8x16
      : use.width === 16
        ? m.i16x8
        : use.width === 32
          ? m.i32x4
          : m.i64x2;
  raw._BinaryenIfSetCondition(
    expr,
    m.local.tee(slot, mask.bitmask(test.value), b.i32),
  );
  use.set(m.local.get(slot, b.i32));
  return true;
}

// br_if evaluates its result before the condition, as does select. When the
// first calculation already extracts the lane bits, retain that exact value.
export function shareComputedMask(
  m: b.Module,
  expr: number,
  func: number,
): boolean {
  const branch = b.getExpressionInfo(expr) as b.BreakInfo | b.SelectInfo;
  const select = branch.id === b.SelectId;
  if (!branch.condition) return false;
  if (select) {
    const alt = b.getExpressionId((branch as b.SelectInfo).ifFalse);
    if (alt !== b.LocalGetId && alt !== b.ConstId) return false;
  }
  const value = select
    ? (branch as b.SelectInfo).ifTrue
    : (branch as b.BreakInfo).value;
  if (!value) return false;
  const count = b.getExpressionInfo(value) as b.UnaryInfo;
  if (
    count.id !== b.UnaryId ||
    ![b.CtzInt32, b.ClzInt32, b.PopcntInt32].includes(count.op)
  )
    return false;
  const test = b.getExpressionInfo(branch.condition) as b.UnaryInfo;
  if (test.id !== b.UnaryId || test.op !== b.AnyTrueVec128) return false;
  const read = b.getExpressionInfo(test.value) as b.LocalGetInfo;
  const bits = b.getExpressionInfo(count.value) as b.UnaryInfo;
  if (read.id !== b.LocalGetId || bits.id !== b.UnaryId) return false;
  const width = widths.get(bits.op);
  if (!width) return false;
  const def = b.getExpressionInfo(bits.value) as b.LocalSetInfo;
  if (
    def.id !== b.LocalSetId ||
    !def.isTee ||
    def.index !== read.index ||
    uniformBits(def.value) < width
  )
    return false;
  const slot = raw._BinaryenFunctionAddVar(func, b.i32);
  raw._BinaryenUnarySetValue(value, m.local.tee(slot, count.value, b.i32));
  const set = select
    ? raw._BinaryenSelectSetCondition
    : raw._BinaryenBreakSetCondition;
  set(expr, m.local.get(slot, b.i32));
  return true;
}

function laneChoice(expr: number) {
  const info = b.getExpressionInfo(expr);
  let value: number, fallback: number, condition: number;
  const block = info.id === b.BlockId ? (info as b.BlockInfo) : undefined;
  if (block) {
    if (block.type !== b.i32 || block.children.length !== 2) return;
    const drop = b.getExpressionInfo(block.children[0]) as b.DropInfo;
    if (drop.id !== b.DropId) return;
    const branch = b.getExpressionInfo(drop.value) as b.BreakInfo;
    if (
      branch.id !== b.BreakId ||
      branch.name !== block.name ||
      !branch.value ||
      !branch.condition
    )
      return;
    value = branch.value;
    condition = branch.condition;
    fallback = block.children[1];
  } else if (info.id === b.SelectId) {
    const select = info as b.SelectInfo;
    value = select.ifTrue;
    condition = select.condition;
    fallback = select.ifFalse;
  } else if (info.id === b.IfId) {
    const branch = info as b.IfInfo;
    if (branch.type !== b.i32 || !branch.ifFalse) return;
    value = branch.ifTrue;
    fallback = branch.ifFalse;
    condition = branch.condition;
  } else return;
  return { block, value, fallback, condition };
}

// A compact word uses all 64 bits. Counting zeros in an empty word
// already produces the lane count, so the separate probe is redundant.
export function packedLaneSentinel(m: b.Module, expr: number, leadingCountFunction = 0): number {
  const choice = laneChoice(expr);
  if (!choice) return expr;
  const { block, value, fallback, condition } = choice;
  const count = b.getExpressionInfo(value) as b.UnaryInfo;
  const test = b.getExpressionInfo(condition) as b.UnaryInfo;
  const miss = b.getExpressionInfo(fallback) as b.ConstInfo;
  if (count.id !== b.UnaryId || count.op !== b.CtzInt32 ||
      test.id !== b.UnaryId || test.op !== b.AnyTrueVec128 || miss.id !== b.ConstId) return expr;
  const bits = b.getExpressionInfo(count.value) as b.UnaryInfo;
  const width = bits.id === b.UnaryId && widths.get(bits.op);
  if (!width || width > 32 || miss.value !== 128 / width) return expr;

  // if evaluates its test first. select and br_if evaluate the value
  // first. In both cases the subsequent read must use the same tee.
  const conditionFirst = b.getExpressionId(expr) === b.IfId;
  const definition = conditionFirst ? test.value : bits.value;
  const read = b.getExpressionInfo(conditionFirst ? bits.value : test.value) as b.LocalGetInfo;
  const tee = b.getExpressionInfo(definition) as b.LocalSetInfo;
  if (tee.id !== b.LocalSetId || !tee.isTee || read.id !== b.LocalGetId || read.index !== tee.index ||
      uniformBits(tee.value) < width) return expr;
  const result = packedLaneIndex(m, definition, width, leadingCountFunction);
  return block ? m.block(block.name, [result], b.i32) : result;
}

// The lowest set bit identifies the first matching lane. A sentinel above
// every real lane gives ctz the caller's chosen result for an empty mask.
export function firstLaneSentinel(m: b.Module, expr: number): number {
  const choice = laneChoice(expr);
  if (!choice) return expr;
  const { block, value, fallback, condition } = choice;
  const count = b.getExpressionInfo(value) as b.UnaryInfo;
  const deflt = b.getExpressionInfo(fallback) as b.ConstInfo;
  const read = b.getExpressionInfo(condition) as b.LocalGetInfo;
  if (
    count.id !== b.UnaryId ||
    count.op !== b.CtzInt32 ||
    read.id !== b.LocalGetId ||
    deflt.id !== b.ConstId ||
    typeof deflt.value !== "number"
  )
    return expr;
  const def = b.getExpressionInfo(count.value) as b.LocalSetInfo;
  if (def.id !== b.LocalSetId || !def.isTee || def.index !== read.index)
    return expr;
  const bits = b.getExpressionInfo(def.value) as b.UnaryInfo;
  const width = bits.id === b.UnaryId && widths.get(bits.op);
  const k = deflt.value;
  if (!width || k < 128 / width || k > 32) return expr;
  const result =
    k === 32 ? value : m.i32.ctz(m.i32.or(count.value, m.i32.const(1 << k)));
  return block ? m.block(block.name, [result], b.i32) : result;
}
