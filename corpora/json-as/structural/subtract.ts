// Removing lane zero when it was escaped gives the remaining run the
// correct parity. A carried escape at a non-slash lane zero is restored below.
@inline
function __structuralSubtract(slashes: u64, carried: bool): u64 {
  const carry = <u64>carried;
  const active = slashes & ~carry;
  const alternating: u64 = 0xaaaaaaaaaaaaaaaa;
  // Borrow propagates through a slash run into its follower exactly when
  // the run is odd. XOR clears the padding bits used to start the borrows.
  const padded = (active << 1) | alternating;
  const followers = (padded - active) ^ alternating;
  return (followers | carry) & ~slashes;
}

export function subtractedFollowers(slashes: u64, carried: bool): u64 {
  return __structuralSubtract(slashes, carried);
}
