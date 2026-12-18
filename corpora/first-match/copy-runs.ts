// Copy complete tiles until a control, marker, or tagged unit is encountered.
export function copyRecords(read: usize, stop: usize, write: usize): usize {
  while (read <= stop) {
    const left = load<v128>(read);
    const right = load<v128>(read, 16);
    const bytes = i8x16.narrow_i16x8_s(left, right);
    const markers = v128.or(i8x16.eq(bytes, i8x16.splat(58)), i8x16.eq(bytes, i8x16.splat(126)));
    const controls = i8x16.lt_u(bytes, i8x16.splat(17));
    const tagsLeft = i16x8.eq(v128.and(left, i16x8.splat(<i16>0xff00)), i16x8.splat(<i16>0xe100));
    const tagsRight = i16x8.eq(v128.and(right, i16x8.splat(<i16>0xff00)), i16x8.splat(<i16>0xe100));
    if (v128.any_true(v128.or(v128.or(markers, controls), v128.or(tagsLeft, tagsRight)))) break;
    store<v128>(write, left);
    store<v128>(write, right, 16);
    read += 32;
    write += 32;
  }
  return read;
}

// The signed byte predicate also stops on a code unit with its high bit set.
export function copyLowRecords(src: usize, last: usize, out: usize): usize {
  while (src <= last) {
    const low = load<v128>(src, 0);
    const high = load<v128>(src, 16);
    const packed = i8x16.narrow_i16x8_s(low, high);
    if (v128.any_true(v128.or(i8x16.lt_s(packed, i8x16.splat(27)),
      v128.or(i8x16.eq(packed, i8x16.splat(61)), i8x16.eq(packed, i8x16.splat(95)))))) {
      break;
    }
    store<v128>(out, low, 0);
    store<v128>(out, high, 16);
    src += 32;
    out += 32;
  }
  return src;
}

export function copyRecordsBatch(base: usize, size: usize): usize {
  return copyRecords(base, base + size - 32, base + size) - base;
}

export function copyLowRecordsBatch(base: usize, size: usize): usize {
  return copyLowRecords(base, base + size - 32, base + size) - base;
}
