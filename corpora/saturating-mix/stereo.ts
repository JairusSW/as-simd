import { mix } from "./ops";

// Add the channel difference to each sample, then hard-clip PCM16.
// For each frame the output is clamp(2*L-R), clamp(2*R-L).
export function widenStereo(dst: usize, src: usize, blocks: usize): void {
  for (let i: usize = 0; i < blocks; i++) {
    const offset = i << 4;
    const samples = v128.load(src + offset);
    const opposite = i8x16.shuffle(samples, samples, 2, 3, 0, 1, 6, 7, 4, 5, 10, 11, 8, 9, 14, 15, 12, 13);
    const difference = mix<i16, bool>(samples, opposite);
    v128.store(dst + offset, mix<i16, i32>(samples, difference));
  }
}
