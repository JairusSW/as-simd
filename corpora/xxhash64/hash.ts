// XXH64, specified in xxHash/doc/xxhash_spec.md.
const p1: u64 = 0x9e3779b185ebca87, p2: u64 = 0xc2b2ae3d27d4eb4f;
const p3: u64 = 0x165667b19e3779f9, p4: u64 = 0x85ebca77c2b2ae63;
const p5: u64 = 0x27d4eb2f165667c5;

@inline function round(state: u64, word: u64): u64 {
  return rotl<u64>(state + p2 * word, 31) * p1;
}

@inline function round2(state: v128, words: v128): v128 {
  const sum = i64x2.add(state, i64x2.mul(words, i64x2.splat(p2)));
  const rotated = v128.or(i64x2.shl(sum, 31), i64x2.shr_u(sum, 33));
  return i64x2.mul(rotated, i64x2.splat(p1));
}

@inline function merge(hash: u64, state: u64): u64 {
  return (hash ^ round(0, state)) * p1 + p4;
}

export function hashBytes(src: usize, length: u32, seed: u64): u64 {
  let remaining = length;
  let hash = seed + p5;
  if (remaining >= 32) {
    let a = seed + p1 + p2, b = seed + p2, c = seed, d = seed - p1;
    let ab = i64x2.replace_lane(i64x2.splat(a), 1, b);
    let cd = i64x2.replace_lane(i64x2.splat(c), 1, d);
    do {
      if (GP_PAIRS < 2) ab = round2(ab, v128.load(src));
      else {
        a = round(a, load<u64>(src));
        b = round(b, load<u64>(src, 8));
      }
      if (GP_PAIRS == 0) cd = round2(cd, v128.load(src, 16));
      else {
        c = round(c, load<u64>(src, 16));
        d = round(d, load<u64>(src, 24));
      }
      src += 32;
      remaining -= 32;
    } while (remaining >= 32);
    if (GP_PAIRS < 2) {
      a = i64x2.extract_lane(ab, 0);
      b = i64x2.extract_lane(ab, 1);
    }
    if (GP_PAIRS == 0) {
      c = i64x2.extract_lane(cd, 0);
      d = i64x2.extract_lane(cd, 1);
    }
    hash = rotl<u64>(a, 1) + rotl<u64>(b, 7) + rotl<u64>(c, 12) + rotl<u64>(d, 18);
    hash = merge(merge(merge(merge(hash, a), b), c), d);
  }
  hash += length;
  while (remaining >= 8) {
    hash = rotl<u64>(hash ^ round(0, load<u64>(src)), 27) * p1 + p4;
    src += 8;
    remaining -= 8;
  }
  if (remaining >= 4) {
    hash = rotl<u64>(hash ^ (u64(load<u32>(src)) * p1), 23) * p2 + p3;
    src += 4;
    remaining -= 4;
  }
  while (remaining--) {
    hash = rotl<u64>(hash ^ (u64(load<u8>(src++)) * p5), 11) * p1;
  }
  hash ^= hash >> 33;
  hash *= p2;
  hash ^= hash >> 29;
  hash *= p3;
  return hash ^ (hash >> 32);
}
