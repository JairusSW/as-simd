// Rolling tags for adjacent sample streams using the XXH64 round function.
const K: u64 = 0xc2b2ae3d27d4eb4f;
const M: u64 = 0x9e3779b185ebca87;

@inline function pair(lo: u64, hi: u64): v128 {
  return i64x2.replace_lane(i64x2.splat(lo), 1, hi);
}

@inline function step(state: v128, input: v128): v128 {
  const sum = i64x2.add(state, i64x2.mul(input, i64x2.splat(K)));
  const rotated = v128.or(i64x2.shl(sum, 31), i64x2.shr_u(sum, 33));
  return i64x2.mul(rotated, i64x2.splat(M));
}

@inline function scalar(state: u64, input: u64): u64 {
  return rotl<u64>(state + input * K, 31) * M;
}

@inline function digest(a: u64, b: u64): u64 {
  return rotl<u64>(a, 19) ^ b;
}

export function stereoSampleTag(src: usize, blocks: u32): u64 {
  let a: u64 = 3, b: u64 = 5;
  if (blocks) {
    if (HAND) {
      do {
        a = scalar(a, load<u64>(src));
        b = scalar(b, load<u64>(src, 8));
        src += 16;
      } while (--blocks);
    } else {
      let ab = pair(a, b);
      do {
        ab = step(ab, v128.load(src));
        src += 16;
      } while (--blocks);
      a = i64x2.extract_lane(ab, 0);
      b = i64x2.extract_lane(ab, 1);
    }
  }
  return digest(a, b);
}

export function multichannelSampleTag(src: usize, blocks: u32): u64 {
  let a: u64 = 3, b: u64 = 5, c: u64 = 7, d: u64 = 11, e: u64 = 13, f: u64 = 17;
  let frames = blocks / 3;
  if (frames) {
    if (HAND) {
      do {
        a = scalar(a, load<u64>(src));
        b = scalar(b, load<u64>(src, 8));
        c = scalar(c, load<u64>(src, 16));
        d = scalar(d, load<u64>(src, 24));
        e = scalar(e, load<u64>(src, 32));
        f = scalar(f, load<u64>(src, 40));
        src += 48;
      } while (--frames);
    } else {
      let ab = pair(a, b), cd = pair(c, d), ef = pair(e, f);
      do {
        ab = step(ab, v128.load(src));
        cd = step(cd, v128.load(src, 16));
        ef = step(ef, v128.load(src, 32));
        src += 48;
      } while (--frames);
      a = i64x2.extract_lane(ab, 0);
      b = i64x2.extract_lane(ab, 1);
      c = i64x2.extract_lane(cd, 0);
      d = i64x2.extract_lane(cd, 1);
      e = i64x2.extract_lane(ef, 0);
      f = i64x2.extract_lane(ef, 1);
    }
  }
  return digest(digest(a, b) + digest(c, d), digest(e, f));
}
