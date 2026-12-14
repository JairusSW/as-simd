@inline function hexWord(bytes: u64): u64 {
  const digit = bytes & 0x0f0f0f0f0f0f0f0f;
  const letter = ((digit + 0x7676767676767676) >> 7) & 0x0101010101010101;
  return digit + 0x3030303030303030 + letter * 39;
}

@inline function widthsWord(bytes: u64): u64 {
  const one: u64 = 0x0101010101010101;
  const high = (bytes >> 7) & one;
  const lead = high & (bytes >> 6);
  const three = lead & (bytes >> 5);
  return (one ^ high) + (lead << 1) + three + (three & (bytes >> 4));
}

@inline function countsWord(bytes: u64): u64 {
  const value = bytes & 0x0f0f0f0f0f0f0f0f;
  const pairs = value - ((value >> 1) & 0x0505050505050505);
  return (pairs & 0x0303030303030303) + ((pairs >> 2) & 0x0303030303030303);
}

const PALETTE = memory.data<i8>([2, -3, 5, -7, 11, -13, 17, -19, 23, -29, 31, -37, 41, -43, 47, -53]);
@inline function paletteWord(bytes: u64): u64 {
  let result: u64 = 0;
  for (let bit = 0; bit < 64; bit += 8) {
    const entry = u8(bytes >> bit);
    if (entry < 16) result |= u64(load<u8>(PALETTE + entry)) << bit;
  }
  return result;
}

const enum Table { Hex, Widths, Counts, Palette }

@inline function lookup(value: u64, table: Table): u64 {
  if (table == Table.Hex) return hexWord(value);
  if (table == Table.Widths) return widthsWord(value);
  if (table == Table.Counts) return countsWord(value);
  return paletteWord(value);
}

@inline function map(dst: usize, src: usize, blocks: u32, table: Table): void {
  while (blocks--) {
    const low = load<u64>(src), high = load<u64>(src, 8);
    const a = lookup(low, table), b = lookup(high, table);
    store<u64>(dst, b, 8);
    store<u64>(dst, a);
    dst += 16;
    src += 16;
  }
}

export function hexDigits(dst: usize, src: usize, unused: usize, blocks: u32): void {
  map(dst, src, blocks, Table.Hex);
}
export function utf8Widths(dst: usize, src: usize, unused: usize, blocks: u32): void {
  map(dst, src, blocks, Table.Widths);
}
export function nibblePopcounts(dst: usize, src: usize, unused: usize, blocks: u32): void {
  map(dst, src, blocks, Table.Counts);
}
export function paletteIndices(dst: usize, src: usize, unused: usize, blocks: u32): void {
  map(dst, src, blocks, Table.Palette);
}
