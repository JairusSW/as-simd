import { checksum } from "./recurrence";
import { foldedChecksum } from "./crc-fold";

function table(): usize {
  const p = memory.data(512);
  for (let i: u32 = 0; i < 256; i++) {
    let v = i << 8;
    for (let bit = 0; bit < 8; bit++) v = (v << 1) ^ ((v & 32768) ? 0x8005 : 0);
    store<u16>(p + i * 2, u16(v));
  }
  return p;
}
const crcTable = table();

export function frameChecksum(_: usize, p: usize, unused: usize, blocks: u32): u32 {
  const end = p + blocks * 16;
  return HAND ? foldedChecksum(p,end) : u16(checksum(crcTable,p,end,0));
}
