import { OBJECT, TOTAL_OVERHEAD } from "rt/common";
import { v128_swar } from "./fallback";
import { V128Fallback } from "./value";

@inline function lengthAt(ptr: usize): i32 {
  return changetype<OBJECT>(ptr - TOTAL_OVERHEAD).rtSize >>> 4;
}

@inline function checkedAddress(ptr: usize, index: i32): usize {
  if (u32(index) >= u32(lengthAt(ptr))) throw new RangeError("Index out of range");
  return ptr + (usize(index) << 4);
}

/** Inline vector storage backed by a pointer-free, GC-managed allocation. */
@final
export class PackedVectorBuffer {
  constructor(length: i32) {
    if (u32(length) > 0x07ffffff) throw new RangeError("Invalid length");
    return changetype<PackedVectorBuffer>(new StaticArray<u64>(length << 1));
  }

  @inline get length(): i32 {
    return lengthAt(changetype<usize>(this));
  }

  @inline static copyFrom(buffer: PackedVectorBuffer, index: i32, src: usize): void {
    const lo = load<u64>(src);
    const hi = load<u64>(src, 8);
    v128_swar(0, hi);
    v128_swar.store(checkedAddress(changetype<usize>(buffer), index), lo, hi);
  }

  @inline static copyTo(dst: usize, buffer: PackedVectorBuffer, index: i32): void {
    const src = checkedAddress(changetype<usize>(buffer), index);
    const lo = load<u64>(src);
    const hi = load<u64>(src, 8);
    v128_swar(0, hi);
    v128_swar.store(dst, lo, hi);
  }

  @operator("[]") private get(index: i32): V128Fallback {
    if (u32(index) >= u32(this.length)) throw new RangeError("Index out of range");
    return this.read(index);
  }

  @unsafe @operator("{}") private read(index: i32): V128Fallback {
    return V128Fallback.load(changetype<usize>(this) + (usize(index) << 4));
  }

  @operator("[]=") private set(index: i32, value: V128Fallback): void {
    if (u32(index) >= u32(this.length)) throw new RangeError("Index out of range");
    this.write(index, value);
  }

  @unsafe @operator("{}=") private write(index: i32, value: V128Fallback): void {
    V128Fallback.store(changetype<usize>(this) + (usize(index) << 4), value);
  }
}
