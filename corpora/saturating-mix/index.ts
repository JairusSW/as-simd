import { mix } from "./ops";

@inline
function run<T, Subtract>(dst: usize, a: usize, b: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; ++i) {
    const offset = i << 4;
    v128.store(dst + offset, mix<T, Subtract>(v128.load(a + offset), v128.load(b + offset)));
  }
}

export function addU8(dst: usize, a: usize, b: usize, blocks: usize): void {
  run<u8, i32>(dst, a, b, blocks);
}

export function subU8(dst: usize, a: usize, b: usize, blocks: usize): void {
  run<u8, bool>(dst, a, b, blocks);
}

export function addI8(dst: usize, a: usize, b: usize, blocks: usize): void {
  run<i8, i32>(dst, a, b, blocks);
}

export function subI8(dst: usize, a: usize, b: usize, blocks: usize): void {
  run<i8, bool>(dst, a, b, blocks);
}

export function addU16(dst: usize, a: usize, b: usize, blocks: usize): void {
  run<u16, i32>(dst, a, b, blocks);
}

export function subU16(dst: usize, a: usize, b: usize, blocks: usize): void {
  run<u16, bool>(dst, a, b, blocks);
}

export function addI16(dst: usize, a: usize, b: usize, blocks: usize): void {
  run<i16, i32>(dst, a, b, blocks);
}

export function subI16(dst: usize, a: usize, b: usize, blocks: usize): void {
  run<i16, bool>(dst, a, b, blocks);
}
