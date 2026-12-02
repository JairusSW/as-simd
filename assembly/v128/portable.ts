import { V128Fallback } from "./value";
import { i8x16 } from "./portable-lanes";

export type v128 = V128Fallback;

// AssemblyScript resolves the static operations through the type alias and
// the sixteen-byte literal constructor through the value declaration.
export function v128(
  a: i8, b: i8, c: i8, d: i8, e: i8, f: i8, g: i8, h: i8,
  i: i8, j: i8, k: i8, l: i8, m: i8, n: i8, o: i8, p: i8,
): V128Fallback {
  return i8x16(a, b, c, d, e, f, g, h, i, j, k, l, m, n, o, p);
}
