// A three-chunk scanner whose checker records the order of dirty chunks.
export let trace: u32 = 0;

function check(input: v128, before: v128, flags: v128): v128 {
  trace = (trace << 8) | i8x16.extract_lane_u(input, 0);
  return v128.or(flags, v128.xor(input, before));
}

function pending(input: v128): v128 {
  return i8x16.sub_sat_u(input, i8x16.splat(-64));
}

function visit(a: v128, b: v128, c: v128, before: v128, carried: v128, flags: v128): v128 {
  const first = i8x16.bitmask(a);
  const second = i8x16.bitmask(b);
  const third = i8x16.bitmask(c);
  const dirtyA = first != 0;
  const dirtyB = second != 0;
  const dirtyC = third != 0;

  if (dirtyA & dirtyB & dirtyC) {
    flags = check(a, before, flags);
    flags = check(b, a, flags);
    flags = check(c, b, flags);
    return flags;
  }
  if (!dirtyA) flags = v128.or(flags, carried);
  if (dirtyA) flags = check(a, before, flags);
  if (dirtyA && !dirtyB) flags = v128.or(flags, pending(a));
  if (dirtyB) flags = check(b, a, flags);
  if (dirtyB && !dirtyC) flags = v128.or(flags, pending(b));
  if (dirtyC) flags = check(c, b, flags);
  return flags;
}

export function scan(address: usize): u32 {
  trace = 0;
  const result = visit(v128.load(address), v128.load(address, 16), v128.load(address, 32),
    v128.load(address, 48), v128.load(address, 64), v128.load(address, 80));
  v128.store(address, result, 96);
  return trace;
}
