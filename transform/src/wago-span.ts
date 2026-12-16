import b from "assemblyscript/binaryen";
import { local } from "./byte-loop.js";
import { simdTarget } from "./target.js";

const raw = b as unknown as {
  _BinaryenFunctionAddVar(func: number, type: number): number;
};

type Input = { cursor: number; offset: number };

const binaryOps = new Map([
  [b.AddSatSVecI16x8, "i16.add_sat_s"],
  [b.SubVecI16x8, "i16.sub"],
  [b.AvgrUVecI8x16, "u8.avgr"],
  [b.AndNotVec128, "andnot"],
]);

function load(expr: number): Input | undefined {
  const info = b.getExpressionInfo(expr) as b.LoadInfo;
  if (
    info.id !== b.LoadId ||
    info.type !== b.v128 ||
    info.bytes !== 16 ||
    info.isAtomic
  )
    return;
  const cursor = local(info.ptr);
  if (cursor !== undefined) return { cursor, offset: info.offset >>> 0 };
  return undefined;
}

function treeLoads(expr: number, op: number, depth = 0): Input[] | undefined {
  const input = load(expr);
  if (input) return [input];
  const info = b.getExpressionInfo(expr) as b.BinaryInfo;
  if (depth >= 2 || info.id !== b.BinaryId || info.op !== op) return;
  const left = treeLoads(info.left, op, depth + 1);
  const right = left && treeLoads(info.right, op, depth + 1);
  if (left && right) return [...left, ...right];
  return undefined;
}

function match(
  expr: number,
  dst: number,
): { name: string; inputs: Input[] } | undefined {
  const info = b.getExpressionInfo(expr);
  if (info.id === b.UnaryId) {
    const { op, value } = info as b.UnaryInfo;
    const input = load(value);
    if (op === b.AbsVecI16x8 && input?.offset === 0)
      return { name: "i16.abs", inputs: [input] };
    return;
  }
  if (info.id !== b.BinaryId) return;
  const { op, left, right } = info as b.BinaryInfo;
  const name = binaryOps.get(op);
  if (name) {
    const a = load(left),
      c = load(right);
    if (a?.offset === 0 && c?.offset === 0) return { name, inputs: [a, c] };
    return;
  }
  if (op !== b.XorVec128 && op !== b.MaxUVecI8x16) return;
  const inputs = treeLoads(expr, op);
  if (inputs?.length !== 3) return;
  if (op === b.XorVec128 && inputs.every((input) => input.offset === 0)) {
    const destination = inputs.findIndex((input) => input.cursor === dst);
    if (destination < 0) return;
    return {
      name: "xor_update",
      inputs: inputs.filter((_, index) => index !== destination),
    };
  }
  if (
    op === b.MaxUVecI8x16 &&
    inputs.every((input) => input.cursor === inputs[0].cursor) &&
    new Set(inputs.map((input) => input.offset)).size === 3 &&
    inputs.every((input) => input.offset <= 2)
  )
    return {
      name: "u8.max3",
      inputs: [{ cursor: inputs[0].cursor, offset: 2 }],
    };
  return undefined;
}

export function wagoSpan(
  m: b.Module,
  func: number,
  body: number[],
  count: number,
  saved: number,
): number {
  if (
    !body.length ||
    !m.hasMemory() ||
    m.getMemoryInfo().shared ||
    m.getFeatures() &
      (b.Features.Memory64 |
        b.Features.MultiMemory |
        b.Features.CustomPageSizes)
  )
    return 0;
  const store = b.getExpressionInfo(body[0]) as b.StoreInfo;
  if (
    store.id !== b.StoreId ||
    store.offset ||
    store.bytes !== 16 ||
    store.isAtomic ||
    b.getExpressionType(store.value) !== b.v128
  )
    return 0;
  const dst = local(store.ptr);
  if (dst === undefined) return 0;
  const plan = match(store.value, dst);
  if (!plan) return 0;
  const schedule = process.env["AS_SIMD_WAGO_SPAN_SCHEDULE"];
  const tuneNeon = schedule === undefined && simdTarget() === "arm64";
  // Offset parity spans favored the standard ARM64 loop scheduler in both sizes.
  if (tuneNeon && plan.name === "xor_update") return 0;

  const cursors = new Set<number>();
  for (const expr of body.slice(1)) {
    const set = b.getExpressionInfo(expr) as b.LocalSetInfo;
    if (
      set.id !== b.LocalSetId ||
      set.isTee ||
      set.index === count ||
      set.index === saved ||
      cursors.has(set.index)
    )
      return 0;
    const advance = b.getExpressionInfo(set.value) as b.BinaryInfo;
    if (
      advance.id !== b.BinaryId ||
      advance.op !== b.AddInt32 ||
      local(advance.left) !== set.index
    )
      return 0;
    const step = b.getExpressionInfo(advance.right) as b.ConstInfo;
    if (step.id !== b.ConstId || step.value !== 16) return 0;
    cursors.add(set.index);
  }
  if (
    !cursors.has(dst) ||
    plan.inputs.some((input) => !cursors.has(input.cursor))
  )
    return 0;

  const len = raw._BinaryenFunctionAddVar(func, b.i32);
  const limit = raw._BinaryenFunctionAddVar(func, b.i64);
  const get = (index: number) => m.local.get(index, b.i32);
  const extend = (index: number) => m.i64.extend_u(get(index));
  const end = (index: number, offset: number) =>
    m.i64.add(extend(index), m.i64.add(extend(len), m.i64.const(offset)));
  const within = (index: number, offset: number) =>
    m.i64.le_u(end(index, offset), m.local.get(limit, b.i64));
  const pointers = [{ cursor: dst, offset: 0 }, ...plan.inputs];
  let safe = within(dst, 0);
  for (const { cursor, offset } of plan.inputs) {
    safe = m.i32.and(safe, within(cursor, offset));
    if (cursor !== dst) {
      // Loading a wider group must not observe a write an earlier
      // iteration would have made to an overlapping input.
      safe = m.i32.and(
        safe,
        m.i32.or(
          m.i32.le_u(get(dst), get(cursor)),
          m.i64.le_u(end(cursor, offset), extend(dst)),
        ),
      );
    }
  }
  const arity = pointers.length + 1;
  const variant = tuneNeon && plan.name === "u8.max3" ? "memory" : schedule;
  const name = variant === "memory" || variant === "memory256" ? variant + "." + plan.name : plan.name;
  const helper = "__as_simd_span_" + name;
  if (!m.getFunction(helper))
    m.addFunctionImport(
      helper,
      "as-simd-span",
      name,
      b.createType(Array(arity).fill(b.i32)),
      b.i32,
    );
  const distance = (offset: number) =>
    m.i32.add(get(len), m.i32.const(offset - 32));
  const invoke = m.call(
    helper,
    [
      ...pointers.map(({ cursor, offset }) =>
        m.i32.add(get(cursor), distance(offset)),
      ),
      get(len),
    ],
    b.i32,
  );
  const shift = () => m.i32.shr_u(get(len), m.i32.const(4));
  const advance = m.block(null, [
    ...[...cursors].map((cursor) =>
      m.local.set(cursor, m.i32.add(get(cursor), get(len))),
    ),
    m.local.set(count, m.i32.sub(get(count), shift())),
  ]);
  const countFits = m.i32.and(
    m.i32.ge_u(get(count), m.i32.const(256)),
    m.i32.lt_u(get(count), m.i32.const(0x10000000)),
  );
  return m.if(
    countFits,
    m.block(null, [
      m.local.set(
        len,
        m.i32.shl(m.i32.and(get(count), m.i32.const(-8)), m.i32.const(4)),
      ),
      m.local.set(
        limit,
        m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16)),
      ),
      m.if(safe, m.if(invoke, advance)),
    ]),
  );
}
