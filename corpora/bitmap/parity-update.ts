@inline function delta(a: usize, b: usize, offset: usize): v128 {
  return v128.xor(v128.load(a + offset), v128.load(b + offset));
}

@inline function apply(dst: usize, offset: usize, change: v128): void {
  const ptr = dst + offset;
  v128.store(ptr, v128.xor(v128.load(ptr), change));
}

function sparseParity(dst: usize, a: usize, b: usize, blocks: u32): u32 {
  const span = u64(blocks) << 4;
  const memoryEnd = u64(memory.size()) << 16;
  if (u64(dst) + span > memoryEnd || u64(a) + span > memoryEnd || u64(b) + span > memoryEnd ||
      (dst > a && u64(a) + span > dst) || (dst > b && u64(b) + span > dst)) return 0;
  let i: u32 = 0;
  for (; blocks - i >= 4; i += 4) {
    const offset = usize(i) << 4;
    const d0 = delta(a, b, offset);
    const d1 = delta(a, b, offset + 16);
    const d2 = delta(a, b, offset + 32);
    const d3 = delta(a, b, offset + 48);
    if (!v128.any_true(v128.or(v128.or(d0, d1), v128.or(d2, d3)))) continue;
    apply(dst, offset, d0);
    apply(dst, offset + 16, d1);
    apply(dst, offset + 32, d2);
    apply(dst, offset + 48, d3);
  }
  return i;
}

export function parityUpdate(dst: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND) {
    const done = sparseParity(dst, a, b, blocks);
    const bytes = usize(done) << 4;
    dst += bytes;
    a += bytes;
    b += bytes;
    blocks -= done;
  }
  while (blocks--) {
    v128.store(dst, v128.xor(v128.load(dst), v128.xor(v128.load(a), v128.load(b))));
    dst += 16;
    a += 16;
    b += 16;
  }
}

export function parityUpdateLeft(dst: usize, a: usize, b: usize, blocks: u32): void {
  if (HAND) {
    const done = sparseParity(dst, a, b, blocks);
    const bytes = usize(done) << 4;
    dst += bytes;
    a += bytes;
    b += bytes;
    blocks -= done;
  }
  while (blocks--) {
    v128.store(dst, v128.xor(v128.xor(v128.load(dst), v128.load(a)), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
}
