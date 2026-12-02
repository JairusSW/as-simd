class Sample {
  sequence: u32;
  value: v128;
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
    record.value = v128.load(p);
    result += i32x4.extract_lane(record.value, 2);
    p += 16;
  }
  return result;
}

export function copyHistory(p: usize, blocks: u32): u32 {
  let result: u32 = 0;
  for (let i: u32 = 0; i < blocks; i++) {
    const src = unchecked(history[i & 31]);
    const dst = unchecked(history[(i & 31) + 32]);
    src.value = v128.load(p);
    dst.value = src.value;
    src.value = i32x4.splat(0);
    result += i32x4.extract_lane(dst.value, 2);
    p += 16;
  }
  return result;
}

export function __record(index: i32): usize {
  return changetype<usize>(unchecked(history[index]));
}
