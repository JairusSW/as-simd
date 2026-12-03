// Each loop differs from the weighted byte sum in one observable detail.
export function previous(p: usize, end: usize, a: u32, b: u32): u64 {
  for (;p<end;p++) { b+=a; a+=load<u8>(p); }
  return u64(b)<<32 | a;
}
export function signed(p: usize, end: usize, a: u32, b: u32): u64 {
  for (;p<end;p++) { a+=load<i8>(p); b+=a; }
  return u64(b)<<32 | a;
}
export function offset(p: usize, end: usize, a: u32, b: u32): u64 {
  for (;p<end;p++) { a+=load<u8>(p,1); b+=a; }
  return u64(b)<<32 | a;
}
export function observable(p: usize, end: usize, a: u32, b: u32): u64 {
  for (;p<end;p++) { a+=load<u8>(p); b+=a; store<u8>(p,u8(b)); }
  return u64(b)<<32 | a;
}
