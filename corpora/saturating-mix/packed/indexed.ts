export function mix16(dst: usize, src: usize, mix: usize, blocks: u32): void {
  const offset = 19 << 4;
  mix16Range(dst - offset, src - offset, mix - offset, 19, blocks + 19);
}

@inline
function mix16Range(dst: usize, src: usize, mix: usize, first: u32, end: u32): void {
  for (let i: u32 = first; i < end; ++i) {
    const offset = usize(i) << 4;
    const left = v128.load(src + offset);
    const right = v128.load(mix + offset);
    v128.store(dst + offset, i16x8.add_sat_s(left, right));
  }
}

export function difference16(dst: usize, src: usize, mix: usize, blocks: u32): void {
  const offset = 19 << 4;
  difference16Range(dst - offset, src - offset, mix - offset, 19, blocks + 19);
}

@inline
function difference16Range(dst: usize, src: usize, mix: usize, first: u32, end: u32): void {
  for (let i: u32 = first; i < end; ++i) {
    const offset = usize(i) << 4;
    const left = v128.load(src + offset);
    const right = v128.load(mix + offset);
    v128.store(dst + offset, i16x8.sub_sat_s(left, right));
  }
}

export function mix8(dst: usize, src: usize, mix: usize, blocks: u32): void {
  const offset = 19 << 4;
  mix8Range(dst - offset, src - offset, mix - offset, 19, blocks + 19);
}

@inline
function mix8Range(dst: usize, src: usize, mix: usize, first: u32, end: u32): void {
  for (let i: u32 = first; i < end; ++i) {
    const offset = usize(i) << 4;
    const left = v128.load(src + offset);
    const right = v128.load(mix + offset);
    v128.store(dst + offset, i8x16.add_sat_s(left, right));
  }
}

export function difference8(dst: usize, src: usize, mix: usize, blocks: u32): void {
  const offset = 19 << 4;
  difference8Range(dst - offset, src - offset, mix - offset, 19, blocks + 19);
}

@inline
function difference8Range(dst: usize, src: usize, mix: usize, first: u32, end: u32): void {
  for (let i: u32 = first; i < end; ++i) {
    const offset = usize(i) << 4;
    const left = v128.load(src + offset);
    const right = v128.load(mix + offset);
    v128.store(dst + offset, i8x16.sub_sat_s(left, right));
  }
}
