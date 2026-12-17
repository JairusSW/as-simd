@external("fixture", "arrival")
declare function arrival(): f64;

@external("fixture", "deadline")
declare function deadline(): i32;

export function arrivalFits(): bool {
  return <f64>deadline() >= Math.ceil(arrival());
}

export function sameFullBin(a: f32, b: f32): bool {
  return Mathf.floor(a) <= Mathf.floor(b);
}

export function fractionalBound(a: f64, b: f64): bool {
  return Math.floor(a) < b;
}
