@inline function countMask(value: v128): i32 {
  return popcnt(i8x16.bitmask(value));
}

export function repeat(p: usize, count: i32): i32 {
  let sum = 0;
  while (count--) {
    const value = v128.load(p, 1);
    sum += countMask(value);
  }
  return sum;
}

let retained: v128 = i8x16.splat(0);
function retainFirst(value: v128, index: i32): void {
  if (index == 0) retained = value;
}
function retainDefault(value: v128, index: i32, saved: v128 = value): void {
  if (index == 0) retained = saved;
}
export function escape(p: usize, viaDefault: bool): i32 {
  for (let i = 0; i < 4; i++) {
    const value = v128.load(p);
    if (viaDefault) retainDefault(value, i);
    else retainFirst(value, i);
    p += 16;
  }
  return i8x16.bitmask(retained);
}
// The original value must survive a reader that mutates the input span.
export function snapshot(p: usize, n: i32): i32 {
  let sum = 0;
  while (n--) {
    const value = v128.load(p);
    store<u8>(p, load<u8>(p) ^ 128);
    sum += i8x16.bitmask(value);
  }
  return sum;
}

export function buffer(): usize {
  return memory.data(64);
}

export function escapeDefaultOnly(p: usize): i32 {
  for (let i = 0; i < 4; i++) {
    const value = v128.load(p);
    retainDefault(value, i);
    p += 16;
  }
  return i8x16.bitmask(retained);
}

export function recursive(p: usize, depth: i32): i32 {
  let result = 0;
  for (let i = 0; i < 2; i++) {
    const value = v128.load(p);
    if (depth) result += recursive(p + 16, depth - 1);
    result += countMask(value);
  }
  return result;
}

let addressCalls: i32;
function observeAddress(ptr: usize): usize {
  addressCalls++;
  return ptr;
}
export function observed(): i32 {
  return addressCalls;
}
export function orderedLoads(dst: usize, a: usize, offset: usize): void {
  v128.store(dst, v128.xor(v128.load(a + offset), v128.load(observeAddress(dst))));
}
export function indexedCopy(dst: usize, a: usize, offset: usize): void {
  v128.store(dst, v128.load(a + offset));
}
