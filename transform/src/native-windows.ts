import b from "assemblyscript/binaryen";
import { simdTarget } from "./target.js";

function as<T extends b.ExpressionInfo>(expr: number, id: number): T | undefined {
  return b.getExpressionId(expr) === id ? b.getExpressionInfo(expr) as T : undefined;
}
const local = (expr: number) => as<b.LocalGetInfo>(expr, b.LocalGetId)?.index;

export function nativeWindowSchedule() {
  const setting = process.env["AS_SIMD_NATIVE_WINDOWS"];
  const engine = process.env["AS_SIMD_ENGINE"];
  const target = simdTarget();
  const profile =
    (target === "x64" && (engine === "v8" || engine === "wago")) ||
    (target === "arm64" && (!engine || engine === "v8" || engine === "jsc" || engine === "wago"));
  const layout = setting ?? (profile ? "roll4" : "");
  if (!["roll2", "roll4", "roll8", "reload4", "reload8", "overlap", "zero"].includes(layout)) return;
  const cutoff = setting === undefined ? (target === "x64" && engine === "wago" ? 256 : 64) : 8;
  const requested = Number(process.env["AS_SIMD_NATIVE_WINDOWS_MIN_BLOCKS"] ?? cutoff);
  return { layout, minimum: [8, 16, 32, 64, 256].includes(requested) ? requested : cutoff };
}

/** Reuse 16-byte-spaced vector loads across three adjacent byte windows. */
export function reuseNativeWindows(
  m: b.Module,
  func: number,
  body: readonly number[],
  count: number,
  saved: number,
  loopName: string,
  schedule: NonNullable<ReturnType<typeof nativeWindowSchedule>>,
): number {
  if (!m.hasMemory() || m.getMemoryInfo().shared ||
      m.getFeatures() & (b.Features.Memory64 | b.Features.MultiMemory) ||
      body.length < 2 || body.length > 4) return 0;
  const store = as<b.StoreInfo>(body[0], b.StoreId);
  if (!store || store.bytes !== 16 || store.offset || store.isAtomic) return 0;
  const dst = local(store.ptr);
  const outer = as<b.BinaryInfo>(store.value, b.BinaryId);
  if (dst === undefined || !outer ||
      ![b.MaxUVecI8x16, b.MinUVecI8x16, b.XorVec128].includes(outer.op)) return 0;

  const inputs: b.LoadInfo[] = [];
  function read(expr: number, depth: number): boolean {
    const load = as<b.LoadInfo>(expr, b.LoadId);
    if (load) {
      if (load.isAtomic || load.bytes !== 16 || load.type !== b.v128) return false;
      inputs.push(load);
      return true;
    }
    const op = as<b.BinaryInfo>(expr, b.BinaryId);
    return !!op && op.op === outer!.op && depth < 2 &&
      read(op.left, depth + 1) && read(op.right, depth + 1);
  }
  if (!read(store.value, 0) || inputs.length !== 3) return 0;
  const src = local(inputs[0].ptr);
  if (src === undefined || inputs.some(x => local(x.ptr) !== src) ||
      inputs.map(x => x.offset).sort((a, d) => a - d).some((x, i) => x !== i)) return 0;

  const cursors = new Set<number>();
  for (const expr of body.slice(1)) {
    const set = as<b.LocalSetInfo>(expr, b.LocalSetId);
    if (!set || set.isTee || set.index === count || set.index === saved ||
        cursors.has(set.index)) return 0;
    const add = as<b.BinaryInfo>(set.value, b.BinaryId);
    if (add?.op !== b.AddInt32 || local(add.left) !== set.index ||
        as<b.ConstInfo>(add.right, b.ConstId)?.value !== 16) return 0;
    cursors.add(set.index);
  }
  if (!cursors.has(src) || !cursors.has(dst)) return 0;

  const { layout, minimum } = schedule;
  const overlap = layout === "overlap" || layout === "zero";
  const width = overlap ? 7 : layout.endsWith("8") ? 8 : layout.endsWith("4") ? 4 : 2;
  const rolling = layout.startsWith("roll");
  const raw = b as unknown as {
    _BinaryenFunctionAddVar(func: number, type: number): number;
    _BinaryenBinary(module: number, op: number, left: number, right: number): number;
  };
  const slot = (type: number) => raw._BinaryenFunctionAddVar(func, type);
  const at = (n: number) => m.local.get(n, b.i32);
  const c = (n: number) => m.i32.const(n);
  const span = slot(b.i64);
  const limit = slot(b.i64);
  const end = (p: number, extra: number) => m.i64.add(
    m.i64.extend_u(at(p)), m.i64.add(m.local.get(span, b.i64), m.i64.const(extra)));
  const fits = (p: number, extra: number) => m.i64.le_u(end(p, extra), m.local.get(limit, b.i64));
  // An overlapping store writes two provisional bytes. Leave them behind the
  // next load or require the whole output to start after the input.
  const preceding = overlap ? m.i64.le_u(
    m.i64.add(m.i64.extend_u(at(dst)), m.i64.const(2)), m.i64.extend_u(at(src)),
  ) : m.i32.le_u(at(dst), at(src));
  const safe = m.i32.and(m.i32.and(fits(src, 2), fits(dst, 0)), m.i32.or(
    preceding, m.i64.le_u(end(src, 2), m.i64.extend_u(at(dst))),
  ));
  const masks = [1, 2].map(shift => Array.from({ length: 16 }, (_, i) => i + shift));
  const vectors = Array.from({ length: overlap ? 1 : width + 1 }, () => slot(b.v128));
  const vector = (i: number) => m.local.get(vectors[i], b.v128);
  const combine = (a: number, d: number) => raw._BinaryenBinary(m.ptr, outer.op, a, d);
  const load = (i: number) => m.local.set(vectors[i], m.v128.load(i * 16, 1, at(src)));
  const output = (offset: number, first: () => number, second: () => number) => {
    const taps = masks.map(mask => m.i8x16.shuffle(first(), second(), mask));
    return m.v128.store(offset, 1, at(dst), combine(combine(first(), taps[0]), taps[1]));
  };
  const label = loopName + "-as-simd-native-windows";
  const steps: number[] = [];
  if (overlap) {
    // Eight 14-byte steps advance the original loop by seven vectors.
    const input = () => vector(0);
    const fill = layout === "zero" ? () => m.v128.const(Array(16).fill(0)) : input;
    for (let offset = 0; offset < width * 16; offset += 14) {
      steps.push(m.local.set(vectors[0], m.v128.load(offset, 1, at(src))));
      steps.push(output(offset, input, fill));
    }
  } else {
    for (let i = rolling ? 1 : 0; i < vectors.length; i++) steps.push(load(i));
    for (let i = 0; i < width; i++) steps.push(output(i * 16, () => vector(i), () => vector(i + 1)));
  }
  if (rolling) steps.push(m.local.set(vectors[0], vector(width)));
  for (const cursor of cursors)
    steps.push(m.local.set(cursor, m.i32.add(at(cursor), c(width * 16))));
  steps.push(m.local.set(count, m.i32.sub(at(count), c(width))));
  // Keep at least one original iteration so the last two bytes never require
  // a speculative full-vector load beyond the source span.
  steps.push(m.br(label, m.i32.gt_u(at(count), c(width))));
  const loop = m.loop(label, m.block(null, steps));
  return m.if(m.i32.ge_u(at(count), c(Math.max(minimum, width + 1))), m.block(null, [
    m.local.set(span, m.i64.shl(m.i64.extend_u(at(count)), m.i64.const(4))),
    m.local.set(limit, m.i64.shl(m.i64.extend_u(m.memory.size()), m.i64.const(16))),
    m.if(safe, rolling ? m.block(null, [load(0), loop]) : loop),
  ]));
}
