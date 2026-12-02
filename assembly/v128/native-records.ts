import { checkedAddress } from "./record-address";

@inline export function copyFrom(buffer: StaticArray<v128>, index: i32, src: usize): void {
  const value = v128.load(src);
  v128.store(checkedAddress(changetype<usize>(buffer), index), value);
}

@inline export function copyTo(dst: usize, buffer: StaticArray<v128>, index: i32): void {
  const src = checkedAddress(changetype<usize>(buffer), index);
  v128.store(dst, v128.load(src));
}

@inline export function copyAtTo(dst: usize, buffer: StaticArray<v128>, index: i32): void {
  copyTo(dst, buffer, index < 0 ? buffer.length + index : index);
}
