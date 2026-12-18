export function tagBatch(cursor: usize, length: usize): usize {
  const begin = cursor, end = cursor + length;
  while (end - cursor >= 16) {
    const bytes = v128.load(cursor);
    const differs = i16x8.ne(bytes, i16x8.splat(<i16>0xaf33));
    if (v128.any_true(differs)) return cursor - begin + (<usize>ctz(i16x8.bitmask(differs)) << 1);
    cursor += 16;
  }
  while (end - cursor >= 2 && load<u16>(cursor) == 0xaf33) cursor += 2;
  return cursor - begin;
}
