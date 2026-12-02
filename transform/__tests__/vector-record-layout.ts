import { Block } from "./vector-alias";

@unmanaged class Header {
  tag: u8;
  samples: Block;
  serial: u32;
}

@unmanaged class Packet extends Header {
  other: v128 = i64x2(17, -3);
  trailer: u16;
}

@unmanaged class EmptyChild extends Packet {}

@unmanaged class Slot<T> {
  previous: Slot<T> | null;
  value: T;
  end: u8;
}

export function layout(index: i32): usize {
  switch (index) {
    case 0: return offsetof<Header>("samples");
    case 1: return offsetof<Header>("serial");
    case 2: return offsetof<Header>();
    case 3: return offsetof<Packet>("other");
    case 4: return offsetof<Packet>("trailer");
    case 5: return offsetof<EmptyChild>();
    case 6: return offsetof<Slot<v128>>("value");
    case 7: return offsetof<Slot<v128>>();
    default: return offsetof<Slot<i32>>();
  }
}

export function storeRecord(ptr: usize, lo: i64, hi: i64): void {
  changetype<Header>(ptr).samples = i64x2(lo, hi);
}

export function readRecord(ptr: usize): i64 {
  return i64x2.extract_lane(changetype<Header>(ptr).samples, 1);
}

export function constructed(): i64 {
  const p = new Packet();
  const box = new Slot<v128>();
  box.value = p.other;
  const copy = box.value;
  box.value = i64x2.splat(91);
  return i64x2.extract_lane(copy, 1) + load<i64>(changetype<usize>(box) + offsetof<Slot<v128>>("value"));
}

let retained: Slot<Block> | null;
export function firstLane(): i64 {
  retained = new Slot<Block>();
  return i64x2.extract_lane(retained!.value, 0);
}

import { v128_swar } from "../../assembly/v128/fallback";

export function interleavedRead(ptr: usize): i64 {
  const slot = changetype<Header>(ptr);
  slot.samples = i64x2(3, 9);
  v128_swar(4, 53);
  const snapshot = slot.samples;
  const saved = v128_swar.take_hi();
  return saved + i64x2.extract_lane(snapshot, 0);
}

let receivers: u32 = 0;
@inline function receiver(ptr: usize, id: u32): Header {
  receivers = receivers * 10 + id;
  return changetype<Header>(ptr);
}
export function moveWithReceivers(dst: usize, src: usize): u32 {
  receivers = 0;
  receiver(dst, 1).samples = receiver(src, 2).samples;
  return receivers;
}
