export function upperBits(p: usize): u32 {
  const value = v128.load(p);
  return popcnt(~i8x16.bitmask(i8x16.eq(value, i8x16.splat(34))));
}

export function genericRange(p: usize): u32 {
  const value = v128.load(p);
  const lower = v128.bitmask<i8>(v128.ge<u8>(value, v128.splat<u8>(129)));
  const upper = v128.bitmask<i8>(v128.le<u8>(value, v128.splat<u8>(237)));
  return popcnt(lower & upper);
}

export function changesInput(p: usize): u32 {
  const value = v128.load(p);
  const quotes = i8x16.bitmask(i8x16.eq(value, i8x16.splat(34)));
  store<u8>(p, 9);
  return popcnt(quotes | i8x16.bitmask(i8x16.eq(value, i8x16.splat(9))));
}

export function truncatesMask(p: usize): u32 {
  const value = v128.load(p);
  const low: i8 = i8(i8x16.bitmask(i8x16.eq(value, i8x16.splat(34))));
  return popcnt<i32>(low);
}

export function splitClasses(p: usize): u32 {
  const value = v128.load(p);
  return popcnt(
    i8x16.bitmask(i8x16.le_u(value, i8x16.splat(10))) |
    i8x16.bitmask(i8x16.eq(value, i8x16.splat(39))) |
    i8x16.bitmask(i8x16.eq(value, i8x16.splat(-89))) |
    i8x16.bitmask(i8x16.ge_u(value, i8x16.splat(-11))),
  );
}

export function maskedInterval(p: usize): u32 {
  const value = v128.load(p);
  const lower = i8x16.bitmask(i8x16.ge_u(value, i8x16.splat(2))) &
    i8x16.bitmask(i8x16.le_u(value, i8x16.splat(6)));
  const upper = i8x16.bitmask(i8x16.ge_u(value, i8x16.splat(18))) &
    i8x16.bitmask(i8x16.le_u(value, i8x16.splat(22)));
  return popcnt(lower | upper);
}

export function rotatedInverted(p: usize): u32 {
  const value = v128.load(p);
  const selected =
    i8x16.bitmask(i8x16.eq(value, i8x16.splat(-3))) |
    i8x16.bitmask(i8x16.eq(value, i8x16.splat(-1))) |
    i8x16.bitmask(i8x16.eq(value, i8x16.splat(29))) |
    i8x16.bitmask(i8x16.eq(value, i8x16.splat(31))) |
    i8x16.bitmask(i8x16.eq(value, i8x16.splat(34)));
  return popcnt(~selected);
}

export function rotatedHigh(p: usize): u32 {
  const value = v128.load(p);
  return popcnt(
    i8x16.bitmask(i8x16.eq(value, i8x16.splat(-37))) |
    i8x16.bitmask(i8x16.eq(value, i8x16.splat(-35))) |
    i8x16.bitmask(i8x16.eq(value, i8x16.splat(-5))) |
    i8x16.bitmask(i8x16.eq(value, i8x16.splat(-3))) |
    i8x16.bitmask(i8x16.eq(value, i8x16.splat(-94))),
  );
}

export function gatedComplement(p: usize): u32 {
  const value = v128.load(p);
  return popcnt(~(
    i8x16.bitmask(i8x16.eq(value, i8x16.splat(-119))) |
    i8x16.bitmask(i8x16.eq(value, i8x16.splat(-118))) |
    i8x16.bitmask(i8x16.eq(value, i8x16.splat(-115))) |
    i8x16.bitmask(i8x16.eq(value, i8x16.splat(-96)))
  ));
}
