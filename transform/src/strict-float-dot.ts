import b from "assemblyscript/binaryen";

function node<T extends b.ExpressionInfo>(expr: number, id: number): T | undefined {
  return expr && b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) as T : undefined;
}
const get = (expr: number) => node<b.LocalGetInfo>(expr, b.LocalGetId)?.index;
const constant = (expr: number) => node<b.ConstInfo>(expr, b.ConstId)?.value;

function step(expr: number, op: number, delta: number): number | undefined {
  const set = node<b.LocalSetInfo>(expr, b.LocalSetId);
  if (!set || set.isTee) return;
  const change = node<b.BinaryInfo>(set.value, b.BinaryId);
  return change?.op === op && get(change.left) === set.index && constant(change.right) === delta
    ? set.index : undefined;
}

/** Group private FP dot products while retaining the original vector add chain. */
export function scheduleStrictFloatDot(
  m: b.Module, func: number, body: number[], label: string, guard: number,
  counter: number, saved: number, width: number, staged: boolean,
): number {
  if (!m.hasMemory() || m.getMemoryInfo().shared ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory | b.Features.SharedEverything) ||
      body.length !== (counter < 0 ? 4 : 3)) return 0;
  const update = node<b.LocalSetInfo>(body[0], b.LocalSetId);
  if (!update || update.isTee || update.index === counter || update.index === saved) return 0;
  const add = node<b.BinaryInfo>(update.value, b.BinaryId);
  const f32 = add?.op === b.AddVecF32x4;
  if (!add || (!f32 && add.op !== b.AddVecF64x2)) return 0;
  const accLeft = get(add.left) === update.index;
  if (!accLeft && get(add.right) !== update.index) return 0;
  const product = node<b.BinaryInfo>(accLeft ? add.right : add.left, b.BinaryId);
  if (!product || product.op !== (f32 ? b.MulVecF32x4 : b.MulVecF64x2)) return 0;
  const a = node<b.LoadInfo>(product.left, b.LoadId), c = node<b.LoadInfo>(product.right, b.LoadId);
  if (!a || !c || a.offset || c.offset || a.isAtomic || c.isAtomic || a.bytes !== 16 || c.bytes !== 16 ||
      a.type !== b.v128 || c.type !== b.v128) return 0;
  const pointers = [get(a.ptr), get(c.ptr)];
  const x = step(body[1], b.AddInt32, 16), y = step(body[2], b.AddInt32, 16);
  if (x === undefined || y === undefined || x === y || !pointers.includes(x) || !pointers.includes(y)) return 0;
  let count = counter;
  let stride = 1;
  if (count < 0) {
    // The public buffer form counts scalar elements rather than vectors.
    const range = node<b.BinaryInfo>(guard, b.BinaryId);
    stride = f32 ? 4 : 2;
    const remaining = step(body[3], b.SubInt32, stride);
    if (range?.op !== b.GeUInt32 || remaining === undefined || get(range.left) !== remaining ||
        constant(range.right) !== stride) return 0;
    count = remaining;
  }
  if (pointers.includes(count) || pointers.includes(saved) || count === update.index) return 0;

  const raw = b as unknown as { _BinaryenFunctionAddVar(f: number, t: number): number };
  const ptr = (local: number) => m.local.get(local, b.i32);
  const groupsIndex = raw._BinaryenFunctionAddVar(func, b.i32);
  const groups = () => ptr(groupsIndex);
  const chunk = width * stride;
  const bits = Math.log2(chunk);
  const length = raw._BinaryenFunctionAddVar(func, b.i64);
  const limit = raw._BinaryenFunctionAddVar(func, b.i64);
  const fits = (local: number) => m.i64.le_u(
    m.i64.add(m.i64.extend_u(ptr(local)), m.local.get(length, b.i64)), m.local.get(limit, b.i64));
  const accumulate = (value: number) => {
    const sum = m.local.get(update.index, b.v128);
    const vector = f32 ? m.f32x4 : m.f64x2;
    return m.local.set(update.index, accLeft ? vector.add(sum, value) : vector.add(value, sum));
  };
  const products: number[] = [], additions: number[] = [];
  for (let i = 0; i < width; ++i) {
    const left = m.v128.load(i * 16, a.align, m.copyExpression(a.ptr));
    const right = m.v128.load(i * 16, c.align, m.copyExpression(c.ptr));
    const value = f32 ? m.f32x4.mul(left, right) : m.f64x2.mul(left, right);
    if (staged) {
      const local = raw._BinaryenFunctionAddVar(func, b.v128);
      products.push(m.local.set(local, value));
      additions.push(accumulate(m.local.get(local, b.v128)));
    } else products.push(accumulate(value));
  }
  const advance = (local: number) => m.local.set(local, m.i32.add(ptr(local), m.i32.const(width * 16)));
  return m.if(m.i32.ge_u(ptr(count), m.i32.const(chunk)), m.block(null, [
    m.local.set(groupsIndex, m.i32.shr_u(ptr(count), m.i32.const(bits))),
    m.local.set(length, m.i64.shl(m.i64.extend_u(groups()), m.i64.const(Math.log2(width * 16)))),
    m.local.set(limit, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
    // Only use static offsets when the whole grouped prefix fits without
    // wrapping. The original loop handles any trap and all remaining vectors.
    m.if(m.i32.and(fits(x), fits(y)), m.block(null, [
      m.local.set(count, m.i32.and(ptr(count), m.i32.const(chunk - 1))),
      m.loop(label, m.block(null, [
        ...products, ...additions, advance(x), advance(y),
        m.br(label, m.local.tee(groupsIndex, m.i32.sub(groups(), m.i32.const(1)), b.i32)),
      ])),
    ])),
  ]));
}
