@inline function spread(x: u64): u64 {
  const low = x & 0xffffffff;
  const pair = (low | (low << 16)) & 0x0000ffff0000ffff;
  return (pair | (pair << 8)) & 0x00ff00ff00ff00ff;
}
@inline function even(x: u64): u32 {
  return <u32>((x & 255) | ((x >> 8) & 0xff00) | ((x >> 16) & 0xff0000) | ((x >> 24) & 0xff000000));
}
export function widen(p: usize, x: u64): u64 {
  const a = spread(x);
  store<u64>(p, a);
  const b = spread(x >> 32);
  store<u64>(p, b, 8);
  return a ^ b;
}
export function narrow(p: usize, x: u64, y: u64): void {
  store<u32>(p, even(x)); store<u32>(p, even(y), 4);
}
export function dependent(p: usize, x: u64): void {
  let y = x;
  store<u32>(p, even(y = x + 11));
  store<u32>(p, even(y), 4);
}
