class Sample {
  sequence: u32;
  padding: u64;
  lo: u64;
  hi: u64;
}
const history = new StaticArray<Sample>(64);
function initialize(): void {
  for (let i = 0; i < 64; i++) unchecked(history[i] = new Sample());
}
initialize();
export function capture(p: usize, blocks: u32): u32 {
  let result: u32 = 0;
  for (let i: u32 = 0; i < blocks; i++) {
    const record = unchecked(history[i & 63]);
    record.sequence = i;
    record.lo = load<u64>(p);
    record.hi = load<u64>(p, 8);
    result += u32(record.hi);
    p += 16;
  }
  return result;
}
export function copyHistory(p: usize, blocks: u32): u32 {
  let result: u32 = 0;
  for (let i: u32 = 0; i < blocks; i++) {
    const src = unchecked(history[i & 31]);
    const dst = unchecked(history[(i & 31) + 32]);
    src.lo = load<u64>(p);
    src.hi = load<u64>(p, 8);
    dst.lo = src.lo;
    dst.hi = src.hi;
    src.lo = 0;
    src.hi = 0;
    result += u32(dst.hi);
    p += 16;
  }
  return result;
}

export function __record(index: i32): usize {
  return changetype<usize>(unchecked(history[index]));
}
