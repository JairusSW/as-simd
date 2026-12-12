// Return all induction variables after the loop so the compiler must restore them.
export function run(dst: usize, a: usize, b: usize, n: u32, result: usize): void {
  while (n--) {
    const source = isDefined(LIVE_IN_PLACE) && LIVE_IN_PLACE ? dst : a;
    v128.store(dst, v128.xor(v128.load(source), v128.load(b)));
    dst += 16;
    a += 16;
    b += 16;
  }
  store<usize>(result, dst);
  store<usize>(result, a, 4);
  store<usize>(result, b, 8);
  store<u32>(result, n, 12);
}
