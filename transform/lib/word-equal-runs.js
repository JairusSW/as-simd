export function wordEqualRunScanner(name, denseTile) {
    const equal = (offset, word) => `(load<u64>(a + ${offset}, ${word * 8}) ^ load<u64>(b + ${offset}, ${word * 8}))`;
    const unchecked = Array.from({ length: 7 }, (_, index) => equal("offset", index + 1)).join(" | ");
    return `
    @noinline function ${name}(dst: usize, a: usize, b: usize, bytes: usize): bool {
      const quarter = (bytes >> 2) & ~usize(63);
      if ((${equal("0", 0)} != 0) && (${equal("quarter", 0)} != 0) &&
          (${equal("2 * quarter", 0)} != 0) && (${equal("3 * quarter", 0)} != 0)) return false;
      let offset: usize = 0;
      while (offset < bytes) {
        const begin = offset;
        while (offset < bytes && ${equal("offset", 0)} == 0 && (${unchecked}) == 0) {
          offset += 64;
        }
        if (offset != begin) memory.fill(dst + begin, 0, offset - begin);
        const stop = bytes - offset < 256 ? bytes : offset + 256;
        while (offset < stop) {
          ${denseTile("a + offset", "b + offset", "dst + offset")}
          offset += 64;
        }
      }
      return true;
    }
  `;
}
