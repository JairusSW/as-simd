// Handwritten reflected CRC with four byte positions per lookup group.
const table = memory.data(4 * 512);
let initialized = false;

function entry(row: usize, byte: u32): u16 {
  return load<u16>(table + row * 512 + 2 * usize(byte));
}

export function crcBatch(start: usize, bytes: usize): u32 {
  if (!initialized) {
    for (let byte: u32 = 0; byte < 256; ++byte) {
      let state = byte;
      for (let bit = 0; bit < 8; ++bit) state = (state >>> 1) ^ ((state & 1) ? 0xa001 : 0);
      store<u16>(table + 2 * usize(byte), state);
    }
    for (let byte: u32 = 0; byte < 256; ++byte) {
      let state: u32 = entry(0, byte);
      for (let row: usize = 1; row < 4; ++row) {
        state = (state >>> 8) ^ entry(0, state & 255);
        store<u16>(table + row * 512 + 2 * usize(byte), state);
      }
    }
    initialized = true;
  }

  let state: u32 = 0;
  while (bytes >= 4) {
    const word = load<u32>(start) ^ state;
    state = entry(3, word & 255) ^ entry(2, (word >>> 8) & 255) ^
      entry(1, (word >>> 16) & 255) ^ entry(0, word >>> 24);
    start += 4;
    bytes -= 4;
  }
  while (bytes--) state = (state >>> 8) ^ entry(0, (state ^ load<u8>(start++)) & 255);
  return state;
}
