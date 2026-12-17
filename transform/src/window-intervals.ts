/** Cover the window with overlapping already-reduced intervals. */
export function windowShifts(taps: number, tapStride: number, seedTaps: number): number[] {
  const sizes = [taps];
  while (sizes[0] > seedTaps) sizes.unshift(Math.max(seedTaps, Math.ceil(sizes[0] / 2)));
  return sizes.slice(1).map((size, i) => (size - sizes[i]) * tapStride);
}
