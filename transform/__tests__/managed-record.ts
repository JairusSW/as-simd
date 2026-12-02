class Leaf {
  constructor(public number: i32) {}
}
class RecordBase {
  header: u8;
  vector: v128 = i64x2(0x70000003, -1);
  leaf: Leaf = new Leaf(83);
}
class Child<T> extends RecordBase {
  other: T;
  tail: Leaf | null;
  constructor(other: T) {
    super();
    this.other = other;
  }
}
class VectorOnly { value: v128; }
let root: Child<v128> | null;
export function create(): usize {
  const record = new Child<v128>(i64x2(-7, 314));
  record.tail = new Leaf(97);
  root = record;
  return changetype<usize>(record);
}
export function layout(i: i32): usize {
  if (i == 0) return offsetof<RecordBase>("vector");
  if (i == 1) return offsetof<RecordBase>("leaf");
  if (i == 2) return offsetof<Child<v128>>("other");
  if (i == 3) return offsetof<Child<v128>>("tail");
  return offsetof<Child<v128>>();
}
export function inspect(): i64 {
  const r = root!;
  return i64x2.extract_lane(r.vector, 1) + i64x2.extract_lane(r.other, 1) + r.leaf.number + r.tail!.number;
}
export function vectorOnly(): usize {
  const v = new VectorOnly();
  v.value = i64x2.splat(-31);
  return changetype<usize>(v);
}
export function recordId(only: bool): u32 {
  return only ? idof<VectorOnly>() : idof<Child<v128>>();
}
class PlainBase { vector: v128; }
class ExtraEdge extends PlainBase { leaf: Leaf = new Leaf(311); }
let edge: ExtraEdge | null;
export function extra(): u32 {
  if (!edge) {
    edge = new ExtraEdge();
    edge!.vector = i64x2.splat(0x7ffffff3);
  }
  return edge!.leaf.number;
}

@unmanaged class Raw { tag: u8; value: v128; }
export function project(p: usize, op: i32): f64 {
  if (op === 0) return i8x16.extract_lane_s(changetype<Raw>(p).value, 0);
  if (op === 1) return i16x8.extract_lane_u(changetype<Raw>(p).value, 2);
  if (op === 2) return f32x4.extract_lane(changetype<Raw>(p).value, 2);
  return f64x2.extract_lane(changetype<Raw>(p).value, 1);
}
export function copy(dst: usize, src: usize): void {
  changetype<Raw>(dst).value = changetype<Raw>(src).value;
}
export function capture(dst: usize, src: usize): void {
  changetype<Raw>(dst).value = v128.load(src, 3);
}
export function fill(dst: usize, n: i32): void {
  changetype<Raw>(dst).value = i32x4.splat(n);
}
import { v128_swar } from "../../assembly/v128/fallback";
export function saved(): u64 { return v128_swar.take_hi(); }

let events: u32 = 0;
let received: RecordBase | null;
function destination(): RecordBase {
  events = events * 10 + 1;
  const r = new RecordBase();
  received = r;
  return r;
}
function source(): RecordBase {
  events = events * 10 + 2;
  const r = new RecordBase();
  r.vector = i64x2(-77, 612);
  __collect();
  return r;
}
export function orderedCopy(): i64 {
  events = 0;
  destination().vector = source().vector;
  const saved = received!.vector;
  received!.vector = i64x2.splat(0);
  __collect();
  return i64(events) * 1000 + i64x2.extract_lane(saved, 1);
}
