import { create, readHigh } from "./provider";
import { high } from "./consumer";
import { guardedRead } from "./guarded";
export { guardedRead as publicRead } from "./barrel";

export function linkedHigh(index: i32): u32 { return high(3, index); }
export function directRead(dst: usize): void { v128.store(dst, create(2)[1]); }
export function freshArgument(): u32 { return readHigh(new StaticArray<v128>(1), 0); }

export function escaped(): StaticArray<v128> {
  const data = new StaticArray<v128>(1);
  data[0] = i8x16.splat(-1);
  guardedRead(data);
  return data;
}
