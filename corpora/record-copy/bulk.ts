@unmanaged class Sample {
  channel: u8;
  value: v128;
}

@unmanaged class Frame {
  timestamp: u64;
  serial: u64;
  flags: u32;
  value: v128;
}

@inline
function transfer<D,S>(dst: usize, src: usize): void {
  const to = dst + offsetof<D>("value");
  const from = src + offsetof<S>("value");
  if (to < dst || from < src) unreachable();
  memory.copy(to, from, 16);
}

@inline
function run<D,S>(dst: usize, src: usize, blocks: usize): void {
  const records = blocks / 3;
  for (let i: usize = 0; i < records; i++) {
    transfer<D,S>(dst + i * offsetof<D>(), src + i * offsetof<S>());
  }
}

export function expandFrames(dst: usize, src: usize, blocks: usize): void {
  run<Frame,Sample>(dst,src,blocks);
}
export function collectSamples(dst: usize, src: usize, blocks: usize): void {
  run<Sample,Frame>(dst,src,blocks);
}
