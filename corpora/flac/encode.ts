// A single mono, 8 kHz, 16-bit verbatim FLAC frame. The caller supplies
// 16..65535 samples and disjoint output space of at least 64 + 2*n bytes.
@inline function union(v: v128): u32 {
  return u32(i16x8.extract_lane_u(v, 0)) | u32(i16x8.extract_lane_u(v, 1)) |
         u32(i16x8.extract_lane_u(v, 2)) | u32(i16x8.extract_lane_u(v, 3)) |
         u32(i16x8.extract_lane_u(v, 4)) | u32(i16x8.extract_lane_u(v, 5)) |
         u32(i16x8.extract_lane_u(v, 6)) | u32(i16x8.extract_lane_u(v, 7));
}

function wastedBits(p: usize, n: u32): u32 {
  let bits: u32 = 0;
  let lanes = i16x8.splat(0), blocks = n >> 3;
  while (blocks--) {
    const v = v128.load(p);
    if (HAND) lanes = v128.or(lanes, v);
    else bits |= union(v);
    p += 16;
  }
  if (HAND) bits = union(lanes);
  for (let i: u32 = 0; i < (n & 7); i++) bits |= load<u16>(p + i * 2);
  return min<u32>(ctz(bits), 15);
}

const crcTable = memory.data(512);
let initialized = false;
function frameChecksum(frame: usize, end: usize): u16 {
  if (!initialized) {
    for (let i: u32 = 0; i < 256; i++) {
      let v = i << 8;
      for (let j = 0; j < 8; j++) v = (v << 1) ^ ((v & 0x8000) ? 0x8005 : 0);
      store<u16>(crcTable + 2 * i, u16(v));
    }
    initialized = true;
  }
  let crc: u32 = 0;
  for (let p = frame; p < end; p++)
    crc = (crc << 8) ^ load<u16>(crcTable + 2 * (((crc >> 8) ^ load<u8>(p)) & 255));
  return u16(crc);
}

function subframe(p: usize, out: usize, n: u32): usize {
  const wasted = wastedBits(p, n);
  store<u8>(out++, wasted ? 3 : 2);
  if (!wasted) {
    let groups = n >> 3;
    while (groups--) {
      const v = v128.load(p);
      v128.store(out, i8x16.shuffle(v, v, 1,0,3,2,5,4,7,6,9,8,11,10,13,12,15,14));
      p += 16; out += 16;
    }
    for (let i: u32 = 0; i < (n & 7); i++) {
      store<u16>(out, bswap<u16>(load<u16>(p))); p += 2; out += 2;
    }
    return out;
  }
  const width = 16 - wasted;
  // Unary wasted-bit count precedes the packed two's-complement samples.
  let acc: u32 = 1, held = wasted;
  if (held >= 8) { store<u8>(out++, u8(acc >> (held - 8))); held -= 8; }
  for (let i: u32 = 0; i < n; i++) {
    acc = (acc << width) | (u32(load<u16>(p + 2 * i)) >> wasted);
    held += width;
    while (held >= 8) { held -= 8; store<u8>(out++, u8(acc >> held)); }
  }
  if (held) store<u8>(out++, u8(acc << (8 - held)));
  return out;
}

export function encode(p: usize, n: u32, dst: usize): u32 {
  if (n < 16 || n > 65535) return 0;
  memory.fill(dst, 0, 42);
  store<u32>(dst, 0x43614c66);
  store<u8>(dst, 0x80, 4); // last metadata block, STREAMINFO
  store<u8>(dst, 34, 7);
  store<u16>(dst, bswap<u16>(u16(n)), 8);
  store<u16>(dst, bswap<u16>(u16(n)), 10);
  store<u64>(dst, bswap<u64>((u64(8000) << 44) | (u64(15) << 36) | n), 18);
  const frame = dst + 42;
  store<u32>(frame, 0x0870f8ff); // fixed block, explicit 16-bit length, mono
  store<u8>(frame, 0, 4);
  store<u16>(frame, bswap<u16>(u16(n - 1)), 5);
  let crc: u32 = 0;
  for (let i = 0; i < 7; i++) {
    crc ^= load<u8>(frame + i);
    for (let j = 0; j < 8; j++) crc = (crc << 1) ^ ((crc & 128) ? 7 : 0);
  }
  store<u8>(frame, u8(crc), 7);
  const end = subframe(p, frame + 8, n);
  store<u16>(end, bswap<u16>(frameChecksum(frame, end)));
  return u32(end + 2 - dst);
}
