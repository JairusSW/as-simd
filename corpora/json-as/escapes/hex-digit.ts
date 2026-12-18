@inline export function nibble(code: u16): i32 {
  if (u32(code - 48) <= 9) return code - 48;
  const folded = code | 32;
  return folded >= 97 && folded <= 102 ? folded - 87 : -1;
}
