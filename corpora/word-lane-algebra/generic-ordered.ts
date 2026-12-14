// Mark pixels that exceed the threshold in both exposures.
export function orderedPixelGate(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    let levels = v128.min<u8>(v128.load(a), v128.load(b));
    if (HAND) levels = v128.gt<u8>(levels, v128.splat<u8>(160));
    else levels = v128.gt<u8>(v128.max<u8>(levels, v128.splat<u8>(32)), v128.splat<u8>(160));
    v128.store(dst, levels);
    dst += 16;
    a += 16;
    b += 16;
  }
}

// Merge two depth maps and cap the result to the valid right-aligned range.
export function orderedDepthLimit(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    let levels = v128.load(a);
    levels = v128.max<u16>(levels, v128.load(b));
    levels = v128.min<u16>(levels, v128.splat<u16>(50000));
    v128.store(dst, levels);
    dst += 16;
    a += 16;
    b += 16;
  }
}

// Filter record identifiers against per-lane lower bounds and an upper bound.
export function orderedRecordRange(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    let tags = v128.load(a);
    tags = v128.and(v128.ge<u32>(tags, v128.load(b)), v128.lt<u32>(tags, v128.splat<u32>(0xb0000000)));
    v128.store(dst, tags);
    dst += 16;
    a += 16;
    b += 16;
  }
}

// Signal a threshold crossing after clipping sensor readings to a usable range.
export function orderedSensorAlarm(dst: usize, a: usize, b: usize, blocks: u32): void {
  while (blocks--) {
    const samples = v128.load(a);
    if (HAND) v128.store(dst, v128.ge<u16>(samples, v128.splat<u16>(31000)));
    else v128.store(dst, v128.ge<u16>(v128.max<u16>(v128.splat<u16>(64),
      v128.min<u16>(samples, v128.splat<u16>(50000))), v128.splat<u16>(31000)));
    dst += 16;
    a += 16;
  }
}
