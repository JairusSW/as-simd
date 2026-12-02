import { v128_swar } from "./fallback";
import { V128Fallback } from "./value";

/** Inline vector storage backed by a pointer-free, GC-managed allocation. */
@final
export class PackedVectorBuffer {
  constructor(length: i32) {
    if (u32(length) > 0x07ffffff) throw new RangeError("Invalid length");
    return changetype<PackedVectorBuffer>(new StaticArray<u64>(length << 1));
  }

  get length(): i32 {
    return changetype<StaticArray<u64>>(this).length >>> 1;
  }

  @inline private address(index: i32): usize {
    if (u32(index) >= u32(this.length)) throw new RangeError("Index out of range");
    return changetype<usize>(this) + (usize(index) << 4);
  }

  @inline static copyFrom(buffer: PackedVectorBuffer, index: i32, src: usize): void {
    const lo = v128_swar.load(src);
    const hi = v128_swar.take_hi();
    v128_swar.store(buffer.address(index), lo, hi);
  }

  @inline static copyTo(dst: usize, buffer: PackedVectorBuffer, index: i32): void {
    const lo = v128_swar.load(buffer.address(index));
    v128_swar.store(dst, lo, v128_swar.take_hi());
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
