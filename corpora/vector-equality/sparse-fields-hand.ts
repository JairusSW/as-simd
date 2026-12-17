import { idAndType as simdIdAndType, recordId as simdRecordId, statusFlags as simdStatusFlags } from "./sparse-fields";

@inline function fits(a: usize, b: usize, blocks: u32): bool {
  const length = u64(blocks) << 4;
  const limit = u64(memory.size()) << 16;
  return !ASC_FEATURE_THREADS && u64(a) + length <= limit && u64(b) + length <= limit;
}

@inline function match(a: usize, b: usize, kind: i32): u32 {
  if (kind == 0) return u32(load<u32>(a) == load<u32>(b));
  const flags = load<u8>(a, 14) ^ load<u8>(b, 14);
  if (kind == 1) return u32((flags & 0x17) == 0);
  return u32(((load<u32>(a) ^ load<u32>(b)) | flags) == 0);
}

@inline function count(a: usize, b: usize, blocks: u32, kind: i32): u32 {
  let total: u32 = 0;
  while (blocks >= 8) {
    const lo = (match(a, b, kind) + match(a + 16, b + 16, kind)) +
      (match(a + 32, b + 32, kind) + match(a + 48, b + 48, kind));
    const hi = (match(a + 64, b + 64, kind) + match(a + 80, b + 80, kind)) +
      (match(a + 96, b + 96, kind) + match(a + 112, b + 112, kind));
    total += lo + hi;
    a += 128;
    b += 128;
    blocks -= 8;
  }
  while (blocks--) {
    total += match(a, b, kind);
    a += 16;
    b += 16;
  }
  return total;
}

export function recordId(_: usize, a: usize, b: usize, blocks: u32): u32 {
  return fits(a, b, blocks) ? count(a, b, blocks, 0) : simdRecordId(0, a, b, blocks);
}

export function statusFlags(_: usize, a: usize, b: usize, blocks: u32): u32 {
  return fits(a, b, blocks) ? count(a, b, blocks, 1) : simdStatusFlags(0, a, b, blocks);
}

export function idAndType(_: usize, a: usize, b: usize, blocks: u32): u32 {
  return fits(a, b, blocks) ? count(a, b, blocks, 2) : simdIdAndType(0, a, b, blocks);
}
