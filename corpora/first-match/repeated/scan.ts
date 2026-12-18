// Ordered native, packed-word, and scalar tiers for the same tag.
export function scanTag(cursor: usize, limit: usize): usize {
  while (cursor + 16 <= limit &&
      !v128.any_true(v128.xor(v128.load(cursor), i16x8.splat(<i16>0xaf33)))) cursor += 16;
  while (cursor + 8 <= limit && load<u64>(cursor) == 0xaf33af33af33af33) cursor += 8;
  while (cursor < limit && load<u16>(cursor) == 0xaf33) cursor += 2;
  return cursor;
}

export function scanByte(cursor: usize, limit: usize): usize {
  while (limit - cursor >= 16 &&
      i8x16.all_true(i8x16.eq(v128.load(cursor), i8x16.splat(<i8>0xa5)))) cursor += 16;
  while (cursor < limit && load<u8>(cursor) == 0xa5) ++cursor;
  return cursor;
}

export function scanWord(cursor: usize, limit: usize): usize {
  while (cursor + 16 <= limit &&
      !v128.any_true(i32x4.ne(v128.load(cursor), i32x4.splat(<i32>0x01dcabef)))) cursor += 16;
  while (cursor < limit && load<u32>(cursor) == 0x01dcabef) cursor += 4;
  return cursor;
}

export function effectful(cursor: usize, limit: usize, audit: usize): usize {
  while (cursor + 16 <= limit &&
      !v128.any_true(v128.xor(v128.load(cursor), i16x8.splat(<i16>0xaf33)))) cursor += 16;
  store<u32>(audit, 0x12345678);
  while (cursor < limit && load<u16>(cursor) == 0xaf33) cursor += 2;
  return cursor;
}

export function mixedTag(cursor: usize, limit: usize): usize {
  while (cursor + 16 <= limit &&
      !v128.any_true(v128.xor(v128.load(cursor), i16x8.splat(<i16>0xaf33)))) cursor += 16;
  while (cursor < limit && load<u16>(cursor) == 0x33af) cursor += 2;
  return cursor;
}

export function tagBatch(cursor: usize, length: usize): usize {
  return scanTag(cursor, cursor + length) - cursor;
}
