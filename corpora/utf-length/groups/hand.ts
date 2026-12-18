@inline
function __lengthHigh(a: v128, b: v128): v128 {
  return i8x16.shuffle(a,b, 1,3,5,7,9,11,13,15,17,19,21,23,25,27,29,31);
}

@inline
function __lengthLow(a: v128, b: v128): v128 {
  return i8x16.shuffle(a,b, 0,2,4,6,8,10,12,14,16,18,20,22,24,26,28,30);
}

@inline
function __lengthTags(high: v128): v128 {
  return i8x16.eq(v128.and(high, i8x16.splat(-8)), i8x16.splat(-40));
}

// Each valid pair adds four bytes. The separate width tests count it as six.
@inline
function __lengthCorrection(a: v128, b: v128): i32 {
  const tagsA = __lengthTags(a), tagsB = __lengthTags(b);
  if (!v128.any_true(v128.or(tagsA, tagsB))) return 0;
  const lowA = v128.and(tagsA, i8x16.shl(a, 5));
  const lowB = v128.and(tagsB, i8x16.shl(b, 5));
  const tags = <u32>i8x16.bitmask(tagsA) | (<u32>i8x16.bitmask(tagsB) << 16);
  const low = <u32>i8x16.bitmask(lowA) | (<u32>i8x16.bitmask(lowB) << 16);
  const high = tags ^ low;
  const boundary: u32 = UTF_LENGTH_MODE == 4 ? 0x80000000 : 0x80808080;
  if ((high & boundary) || low != high << 1) return -1;
  return 2 * popcnt(low);
}

@inline
function __lengthWidths(sum: v128, high: v128, lo: v128): v128 {
  const ascii = i8x16.eq(v128.or(high, i8x16.shr_u(lo, 7)), i8x16.splat(0));
  const short = i8x16.lt_u(high, i8x16.splat(8));
  // Count the bytes omitted from the maximum width of three bytes per unit.
  return i8x16.sub(i8x16.sub(sum, ascii), short);
}

@inline
function __lengthWord(w: u64): i32 {
  const tags = (w & 0xF800F800F800F800) ^ 0xD800D800D800D800;
  if (((tags - 0x0001000100010001) & ~tags & 0x8000800080008000) != 0) return -1;
  const aboveAscii = w & 0xFF80FF80FF80FF80;
  const aboveShort = w & 0xF800F800F800F800;
  const ascii = (aboveAscii - 0x0001000100010001) & ~aboveAscii & 0x8000800080008000;
  const short = (aboveShort - 0x0001000100010001) & ~aboveShort & 0x8000800080008000;
  return <i32>popcnt(ascii) + <i32>popcnt(short);
}

// Returns the number of code units consumed in the high word and their
// encoded size in the low word. The caller resumes the original scan.
@inline
function __lengthPrefix(src: usize, len: i32): u64 {
  if (len < 256) return 0;
  // A legal pair spanning adjacent vectors can bypass the original slow
  // path. Prove the full span is readable before changing that decision.
  if (UTF_LENGTH_MODE == 4 &&
      <u64>src + (<u64><u32>len << 1) > (<u64>memory.size() << 16)) return 0;

  let pos = 0;
  let total = 0;
  while (pos <= len - 32) {
    const limit = pos + (UTF_LENGTH_MODE == 1 ? 32 : min<i32>((len - pos) & ~31, 1024));
    let aSum = i8x16.splat(0), bSum = i8x16.splat(0);
    let gross = 0;
    while (pos < limit) {
      const p = src + (<usize>pos << 1);
      const a = v128.load(p);
      const b = v128.load(p, 16);
      if (UTF_LENGTH_MODE == 3) {
        const c0 = load<u64>(p, 32), c1 = load<u64>(p, 40);
        const d0 = load<u64>(p, 48), d1 = load<u64>(p, 56);
        if (((c0 | c1 | d0 | d1) & 0xff80ff80ff80ff80) == 0 &&
            !v128.any_true(v128.and(v128.or(a,b), i16x8.splat(-128)))) {
          gross += 32;
          pos += 32;
          continue;
        }
        const w0 = __lengthWord(c0), w1 = __lengthWord(c1);
        const w2 = __lengthWord(d0), w3 = __lengthWord(d1);
        if ((w0 | w1 | w2 | w3) < 0) break;
        const hi = __lengthHigh(a,b);
        const correction = __lengthCorrection(hi, i8x16.splat(0));
        if (correction < 0) break;
        aSum = __lengthWidths(aSum, hi, __lengthLow(a,b));
        gross += 96 - correction - (w0 + w1 + w2 + w3);
      } else {
        const c = v128.load(p, 32);
        const d = v128.load(p, 48);
        const any = v128.or(v128.or(a,b), v128.or(c,d));
        if (!v128.any_true(v128.and(any, i16x8.splat(-128)))) {
          gross += 32;
          pos += 32;
          continue;
        }
        const hiA = __lengthHigh(a,b), hiB = __lengthHigh(c,d);
        const correction = __lengthCorrection(hiA, hiB);
        if (correction < 0) break;
        aSum = __lengthWidths(aSum, hiA, __lengthLow(a,b));
        bSum = __lengthWidths(bSum, hiB, __lengthLow(c,d));
        gross += 96 - correction;
      }
      pos += 32;
    }
    const bytes = i8x16.add(aSum,bSum);
    const words = i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(bytes));
    total += gross - (i32x4.extract_lane(words,0) + i32x4.extract_lane(words,1) +
                      i32x4.extract_lane(words,2) + i32x4.extract_lane(words,3));
    if (pos < limit) break;
  }
  return (<u64><u32>pos << 32) | <u32>total;
}

@inline
function __lengthCarry(a: v128, b: v128): i32 {
  const tagsA = __lengthTags(a), tagsB = __lengthTags(b);
  if (!v128.any_true(v128.or(tagsA, tagsB))) return 0;
  const lowA = v128.and(tagsA, i8x16.shl(a, 5));
  const lowB = v128.and(tagsB, i8x16.shl(b, 5));
  const tags = <u32>i8x16.bitmask(tagsA) | (<u32>i8x16.bitmask(tagsB) << 16);
  const low = <u32>i8x16.bitmask(lowA) | (<u32>i8x16.bitmask(lowB) << 16);
  const high = tags ^ low;
  if (low != high << 1) return -1;
  // Low byte is the width correction. Bit 8 requests one more unit.
  return (2 * popcnt(low)) | <i32>((high >> 31) << 8);
}

@inline
function __lengthSeams(src: usize, len: i32): u64 {
  if (len < 256 || len > 0x7fffffdf || <u64>src + (<u64><u32>len << 1) > (<u64>memory.size() << 16)) return 0;
  let pos = 0;
  if (UTF_LENGTH_MODE == 6) {
    while (pos <= len - 32) {
      const p = src + (<usize>pos << 1);
      const a = v128.or(v128.load(p), v128.load(p, 16));
      const b = v128.or(v128.load(p, 32), v128.load(p, 48));
      if (v128.any_true(v128.and(v128.or(a,b), i16x8.splat(-128)))) break;
      pos += 32;
    }
  }
  let total = pos;
  while (pos <= len - 32) {
    const limit = pos + min<i32>(len - pos, 1024);
    let aSum = i8x16.splat(0), bSum = i8x16.splat(0);
    let gross = 0;
    let rejected = false;
    while (pos <= limit - 32) {
      const p = src + (<usize>pos << 1);
      const a = v128.load(p), b = v128.load(p, 16);
      const c = v128.load(p, 32), d = v128.load(p, 48);
      const any = v128.or(v128.or(a,b), v128.or(c,d));
      if (!v128.any_true(v128.and(any, i16x8.splat(-128)))) {
        gross += 32;
        pos += 32;
        continue;
      }
      const hiA = __lengthHigh(a,b), hiB = __lengthHigh(c,d);
      const correction = __lengthCarry(hiA, hiB);
      if (correction < 0) { rejected = true; break; }
      const carry = correction >> 8;
      if (carry && (pos + 32 == len || (load<u16>(p, 64) & 0xfc00) != 0xdc00)) {
        rejected = true;
        break;
      }
      aSum = __lengthWidths(aSum, hiA, __lengthLow(a,b));
      bSum = __lengthWidths(bSum, hiB, __lengthLow(c,d));
      gross += 96 + carry - (correction & 255);
      pos += 32 + carry;
    }
    const bytes = i8x16.add(aSum,bSum);
    const words = i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(bytes));
    total += gross - (i32x4.extract_lane(words,0) + i32x4.extract_lane(words,1) +
                      i32x4.extract_lane(words,2) + i32x4.extract_lane(words,3));
    if (rejected) break;
  }
  return (<u64><u32>pos << 32) | <u32>total;
}
