// Check four 16-bit tags in a compact binary record header.
@inline function inBand(tag: u16): bool {
  return <u32>(tag - 0xa022) <= 9;
}

@inline function result(start: usize, pos: usize, tag: u16, pair: u32): u64 {
  return (<u64>pair << 32) | (u64(pos - start) << 16) | tag;
}

export function scalar(start: usize): u64 {
  let pos = start;
  let tag: u16 = 0;
  do {
    pos += 2; tag = load<u16>(pos);
    if (!inBand(tag)) break;
    pos += 2; tag = load<u16>(pos);
    if (!inBand(tag)) break;
    pos += 2; tag = load<u16>(pos);
    if (!inBand(tag)) break;
    pos += 2; tag = load<u16>(pos);
    if (!inBand(tag)) break;
    pos += 2;
  } while (false);
  return result(start, pos, tag, 0);
}

export function paired(start: usize): u64 {
  let pos = start;
  let tag: u16 = 0;
  let pair: u32 = 0x77aabbcc;
  do {
    pos += 2; tag = load<u16>(pos);
    if (!inBand(tag)) break;
    pos += 2; tag = load<u16>(pos);
    if (!inBand(tag)) break;
    pos += 2;
    pair = load<u32>(pos);
    tag = <u16>(pair & 65535);
    if (!inBand(tag)) break;
    pos += 2;
    tag = <u16>(pair >> 16);
    if (!inBand(tag)) break;
    pos += 2;
  } while (false);
  return result(start, pos, tag, pair);
}
