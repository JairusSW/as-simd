import * as words from "../../assembly/v128/word-memory";
import * as original from "./threshold-meter";

@inline function safe(dst: usize, src: usize, count: u32): bool {
  const length = u64(count) << 4;
  const limit = u64(memory.size()) << 16;
  return u64(src) + length <= limit && u64(dst) + length <= limit &&
    (dst <= src || u64(src) + length <= u64(dst));
}

@inline function render<T, Subtract>(value: u64, bias: u64): u64 {
  if (!isSigned<T>()) return words.uniformSaturationWord<T, Subtract>(value, bias);
  const sign: u64 = 0x8000800080008000;
  return words.uniformSaturationWord<T, Subtract>(value ^ sign, bias) ^ sign;
}

@inline function meter<T, Subtract, Invert>(dst: usize, src: usize, blocks: u32, bias: u64, cutoff: u64): u32 {
  const lanes = blocks * (16 / u32(sizeof<T>()));
  let total: u32 = 0;
  while (blocks != 0) {
    let remaining = min<u32>(64, blocks);
    blocks -= remaining;
    let bins: u64 = 0;
    while (remaining-- != 0) {
      const lo = load<u64>(src), hi = load<u64>(src, 8);
      bins += words.meterPair<T, i32, i32>(lo, hi, cutoff);
      store<u64>(dst, render<T, Subtract>(lo, bias));
      store<u64>(dst, render<T, Subtract>(hi, bias), 8);
      src += 16;
      dst += 16;
    }
    total += words.sumMeter<T, bool>(bins);
  }
  return isBoolean<Invert>() ? lanes - total : total;
}

export function highlightMeter(dst: usize, src: usize, unused: usize, blocks: u32): u32 {
  if (!safe(dst, src, blocks)) return original.highlightMeter(dst, src, unused, blocks);
  return meter<u8, i32, i32>(dst, src, blocks, 0x1818181818181818, 0xb0b0b0b0b0b0b0b0);
}

export function shadowMeter(dst: usize, src: usize, unused: usize, blocks: u32): u32 {
  if (!safe(dst, src, blocks)) return original.shadowMeter(dst, src, unused, blocks);
  return meter<u8, bool, bool>(dst, src, blocks, 0x2020202020202020, 0x4040404040404040);
}

export function pcmGateMeter(dst: usize, src: usize, unused: usize, blocks: u32): u32 {
  if (!safe(dst, src, blocks)) return original.pcmGateMeter(dst, src, unused, blocks);
  return meter<i16, i32, i32>(dst, src, blocks, 0x1b581b581b581b58, 0x64a664a664a664a6);
}

export function pcmFloorMeter(dst: usize, src: usize, unused: usize, blocks: u32): u32 {
  if (!safe(dst, src, blocks)) return original.pcmFloorMeter(dst, src, unused, blocks);
  return meter<i16, bool, bool>(dst, src, blocks, 0x1b581b581b581b58, 0x9b589b589b589b58);
}
