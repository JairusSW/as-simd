import { borrowExtremum } from "../../assembly/v128/word-memory";

export function bounds(a: u64, b: u64, width: i32, signed: bool, maximum: bool, shift: bool): u64 {
  if (width == 8) return signed ? select<i8>(a, b, maximum, shift) : select<u8>(a, b, maximum, shift);
  if (width == 16) return signed ? select<i16>(a, b, maximum, shift) : select<u16>(a, b, maximum, shift);
  return signed ? select<i32>(a, b, maximum, shift) : select<u32>(a, b, maximum, shift);
}

@inline function select<T>(a: u64, b: u64, maximum: bool, shift: bool): u64 {
  if (maximum) return shift ? borrowExtremum<T, bool, bool>(a, b) : borrowExtremum<T, bool, i32>(a, b);
  return shift ? borrowExtremum<T, i32, bool>(a, b) : borrowExtremum<T, i32, i32>(a, b);
}
