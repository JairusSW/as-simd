// A four-window byte classification unrelated to UTF-8.
@inline function window(current: v128, earlier: v128): v128 {
  return i8x16.shuffle(current, earlier, 30, 31, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13);
}

@inline function high(input: v128): v128 {
  return v128.and(i16x8.shr_u(input, 4), i8x16.splat(15));
}

@inline function firstTable(): v128 {
  return i8x16(126, 91, 25, 5, -57, -112, -10, 20, 40, 60, -80, -100, -120, 127, 30, 60);
}

@inline function flags(current: v128, predecessor: v128): v128 {
  const a = i8x16.swizzle(firstTable(), high(predecessor));
  const b = i8x16.swizzle(i8x16(63, -58, 42, -10, -80, 90, 110, 33, 77, 41, -111, 11, 66, -91, 22, 35),
    v128.and(predecessor, i8x16.splat(15)));
  const c = i8x16.swizzle(i8x16(73, 55, -25, -59, 74, 80, 90, 20, -40, 60, 80, 100, 120, -127, 30, 60),
    high(current));
  return v128.and(v128.and(a, b), c);
}

export let trace: i32 = 0;
let limit: i32 = 0;

function finish(current: v128, earlier: v128, result: v128): v128 {
  trace = trace * 31 + i8x16.extract_lane_u(current, 0);
  --limit;
  if (limit == 0) unreachable();
  return v128.xor(result, v128.and(current, earlier));
}

@inline function check(current: v128, earlier: v128, accum: v128): v128 {
  const joined = window(current, earlier);
  const result = flags(current, joined);
  return v128.or(accum, finish(current, earlier, result));
}

function classify(a: v128, b: v128, c: v128, d: v128, incoming: v128, accum: v128): v128 {
  accum = check(a, incoming, accum);
  accum = check(b, a, accum);
  accum = check(c, b, accum);
  accum = check(d, c, accum);
  return accum;
}

export function scan(ptr: usize, trapOn: i32): void {
  trace = 0;
  limit = trapOn;
  const result = classify(v128.load(ptr), v128.load(ptr, 16), v128.load(ptr, 32),
    v128.load(ptr, 48), v128.load(ptr, 64), v128.load(ptr, 80));
  v128.store(ptr, result, 96);
}
