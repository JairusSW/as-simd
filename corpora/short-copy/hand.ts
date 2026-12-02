// The high store proves the destination span is in bounds before any
// lower byte changes. Taking both source snapshots first permits overlap.
@inline function ends<T>(dst: usize, src: usize, tail: usize): void {
  const first = load<T>(src);
  const last = load<T>(src + tail);
  store<T>(dst + tail, last);
  store<T>(dst, first);
}

export function ranges(dst: usize, src: usize, size: usize): void {
  if (size > 0 && size <= 32 && (src | dst) <= usize.MAX_VALUE - 32) {
    if (size >= 16) ends<v128>(dst, src, size - 16);
    else if (size >= 8) ends<u64>(dst, src, size - 8);
    else if (size >= 4) ends<u32>(dst, src, size - 4);
    else if (size >= 2) ends<u16>(dst, src, size - 2);
    else store<u8>(dst, load<u8>(src));
  } else memory.copy(dst, src, size);
}

export function fixed(dst: usize, src: usize, size: usize): void {
  switch (size) {
    case 4: store<u32>(dst, load<u32>(src)); break;
    case 8: store<u64>(dst, load<u64>(src)); break;
    case 12: {
      const first = load<u64>(src);
      const last = load<u32>(src, 8);
      store<u32>(dst, last, 8);
      store<u64>(dst, first);
      break;
    }
    case 16: store<v128>(dst, load<v128>(src)); break;
    case 32: {
      const first = load<v128>(src);
      const last = load<v128>(src, 16);
      store<v128>(dst, last, 16);
      store<v128>(dst, first);
      break;
    }
    default: memory.copy(dst, src, size);
  }
}
