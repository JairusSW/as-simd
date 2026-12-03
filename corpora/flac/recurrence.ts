// Export the full accumulator. The upper bits can contain the shifted
// history of earlier iterations, even though the checksum is 16-bit.
export function checksum(table: usize, start: usize, end: usize, seed: u32): u32 {
  let crc = seed;
  for (let p = start; p < end; p++)
    crc = (crc << 8) ^ load<u16>(table + (((crc >> 8) ^ load<u8>(p)) & 255) * 2);
  return crc;
}
