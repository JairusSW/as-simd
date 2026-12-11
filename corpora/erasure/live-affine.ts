@inline function twice(x: u64): u64 {
  const carry = (x >> 7) & 0x0101010101010101;
  return ((x << 1) & 0xfefefefefefefefe) ^ (carry | (carry << 2) | (carry << 3) | (carry << 4));
}

// Keep a partial result live after the store and give the output map a bias.
export function biasedProduct(dst: usize, x: u64): u64 {
  const doubled = twice(x);
  const quadrupled = twice(doubled);
  store<u64>(dst, doubled ^ quadrupled ^ twice(quadrupled) ^ 0x6565656565656565);
  return quadrupled;
}
