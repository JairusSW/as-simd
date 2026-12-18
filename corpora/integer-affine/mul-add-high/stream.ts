import { carryOut as highSum } from "./limbs";

export function decimal(value: u64, carry: u64): u64 {
  return highSum(value, 10, carry);
}

export function largestSmall(value: u64, carry: u64): u64 {
  return highSum(0xffffffff, value, carry);
}

export function large(value: u64, carry: u64): u64 {
  return highSum(value, 0x100000001, carry);
}

export function variable(value: u64, factor: u64, carry: u64): u64 {
  return highSum(value, factor, carry);
}

export function ordered(p: usize): u64 {
  return highSum(load<u64>(p), 10, writeThenRead(p));
}

function writeThenRead(p: usize): u64 {
  store<u64>(p, 0);
  return load<u64>(p, 8);
}

export function sumCarries(ptr: usize, bytes: usize): u32 {
  let sum: u32 = 0;
  while (bytes >= 16) {
    sum += <u32>highSum(load<u64>(ptr), 10, load<u64>(ptr, 8));
    ptr += 16;
    bytes -= 16;
  }
  return sum;
}
