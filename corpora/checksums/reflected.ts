// A reflected CRC-16 table at a caller-selected address.
export function checksum(table: usize, start: usize, end: usize, seed: u32): u32 {
  let state = seed;
  for (let at = start; at < end; ++at) {
    state = (state >>> 8) ^ load<u16>(table + ((state ^ load<u8>(at)) & 255) * 2);
  }
  return state;
}

export function checksum16(table: usize, start: usize, end: usize, seed: u16): u16 {
  let state = seed;
  for (let at = start; at < end; ++at) {
    state = (state >>> 8) ^ load<u16>(table + ((state ^ load<u8>(at)) & 255) * 2);
  }
  return state;
}

const table = memory.data(512);
let initialized = false;

export function crcBatch(start: usize, bytes: usize): u32 {
  if (!initialized) {
    for (let byte: u32 = 0; byte < 256; ++byte) {
      let state = byte;
      for (let bit = 0; bit < 8; ++bit) state = (state >>> 1) ^ ((state & 1) ? 0xa001 : 0);
      store<u16>(table + 2 * byte, state);
    }
    initialized = true;
  }
  return checksum(table, start, start + bytes, 0);
}
