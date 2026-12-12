  // Try an eight-lane block immediately and finish small or unsafe spans
  // with the original SWAR loop below.
  const memoryEnd = u64(memory.size()) << 16;
  while (remaining >= 16 && u64(ptr) + 16 <= memoryEnd) {
    const block = i16x8.sub(v128.load(ptr), i16x8.splat(48));
    const invalid = i16x8.bitmask(i16x8.gt_u(block, i16x8.splat(9)));
    if (invalid) return ptr + usize(ctz(invalid) << 1);
    ptr += 16;
    remaining -= 16;
  }
