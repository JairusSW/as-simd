import { Runtime } from "shared/runtime";
import { BLOCK_MAXSIZE } from "rt/common";
import { E_INVALIDLENGTH } from "util/error";
import { lengthAt, checkedAddress } from "./record-address";
import { v128_swar } from "./fallback";
import { V128Fallback } from "./value";

/** Inline vector storage backed by a pointer-free, GC-managed allocation. */
@final
export class PackedVectorBuffer {
  constructor(length: i32) {
    if (isDefined(__AS_SIMD_RAW_VECTOR_ARRAY_ID)) {
      if (u32(length) > u32(BLOCK_MAXSIZE) >>> 4) throw new RangeError("Invalid length");
      const size = usize(length) << 4;
      const ptr = __new(size, PackedVectorBuffer.vectorTypeId());
      if (ASC_RUNTIME != Runtime.Incremental) memory.fill(ptr, 0, size);
      return changetype<PackedVectorBuffer>(ptr);
    }
    if (u32(length) > 0x07ffffff) throw new RangeError("Invalid length");
    return changetype<PackedVectorBuffer>(new StaticArray<u64>(length << 1));
  }

  @inline static vectorTypeId(): u32 { return idof<StaticArray<v128>>(); }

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

  at(index: i32): V128Fallback {
    return this.get(index < 0 ? this.length + index : index);
  }

  fill(value: V128Fallback, start: i32 = 0, end: i32 = i32.MAX_VALUE): PackedVectorBuffer {
    const length = this.length;
    const lo = value.lo;
    const hi = value.hi;
    const limit = relativeIndex(end, length);
    for (let i = relativeIndex(start, length); i < limit; i++) {
      const ptr = changetype<usize>(this) + (usize(i) << 4);
      store<u64>(ptr, lo);
      store<u64>(ptr, hi, 8);
    }
    return this;
  }

  copyWithin(target: i32, start: i32, end: i32 = i32.MAX_VALUE): PackedVectorBuffer {
    const length = this.length;
    changetype<StaticArray<u64>>(this).copyWithin(
      relativeIndex(target, length) << 1,
      relativeIndex(start, length) << 1,
      relativeIndex(end, length) << 1,
    );
    return this;
  }

  // The transform proves that the explicit slice result type is a static
  // vector array and preserves the type argument at the original call site.
  slice<U = PackedVectorBuffer>(start: i32 = 0, end: i32 = i32.MAX_VALUE): PackedVectorBuffer {
    const length = this.length;
    const first = relativeIndex(start, length);
    const count = max(relativeIndex(end, length) - first, 0);
    const result = new PackedVectorBuffer(count);
    memory.copy(changetype<usize>(result), changetype<usize>(this) + (usize(first) << 4), usize(count) << 4);
    return result;
  }

  concat<U = PackedVectorBuffer>(other: PackedVectorBuffer): PackedVectorBuffer {
    const left = this.length;
    const right = other.length;
    const length = left + right;
    if (u32(length) > u32(BLOCK_MAXSIZE) >>> 4) throw new Error(E_INVALIDLENGTH);
    const id = isDefined(__AS_SIMD_RAW_VECTOR_ARRAY_ID)
      ? PackedVectorBuffer.vectorTypeId()
      : idof<StaticArray<u64>>();
    const result = __new(usize(length) << 4, id);
    const leftBytes = usize(left) << 4;
    memory.copy(result, changetype<usize>(this), leftBytes);
    memory.copy(result + leftBytes, changetype<usize>(other), usize(right) << 4);
    return changetype<PackedVectorBuffer>(result);
  }

  reverse(): PackedVectorBuffer {
    const ptr = changetype<usize>(this);
    for (let i = 0, j = this.length - 1; i < j; i++, j--) {
      const front = ptr + (usize(i) << 4);
      const back = ptr + (usize(j) << 4);
      const lo = load<u64>(front);
      const hi = load<u64>(front, 8);
      memory.copy(front, back, 16);
      store<u64>(back, lo);
      store<u64>(back, hi, 8);
    }
    return this;
  }

  @inline static copyAtTo(dst: usize, buffer: PackedVectorBuffer, index: i32): void {
    PackedVectorBuffer.copyTo(dst, buffer, index < 0 ? buffer.length + index : index);
  }

  @inline initialize(index: i32, value: V128Fallback): PackedVectorBuffer {
    this.set(index, value);
    return this;
  }

  static fromLiteral(values: StaticArray<V128Fallback>): PackedVectorBuffer {
    const buffer = new PackedVectorBuffer(values.length);
    for (let i = 0; i < values.length; ++i) {
      const value = unchecked(values[i]);
      if (changetype<usize>(value)) buffer.write(i, value);
    }
    return buffer;
  }
}

@inline function relativeIndex(index: i32, length: i32): i32 {
  return index < 0 ? max(length + index, 0) : min(index, length);
}
