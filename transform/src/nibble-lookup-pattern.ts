export type SimpleNibbleLookup = { kind: "popcount" } |
  { kind: "ordinal"; bias: number; threshold: number; bump: number };

export function simpleNibbleLookup(bytes: readonly number[]): SimpleNibbleLookup | undefined {
  if (bytes.length !== 16) return;
  if (bytes.every((byte, i) => byte === (i & 1) + ((i >> 1) & 1) + ((i >> 2) & 1) + (i >> 3)))
    return { kind: "popcount" };
  // A ramp with one upward jump can add a byte bias and a comparison mask.
  const bias = bytes[0];
  const threshold = bytes.findIndex((byte, i) => byte !== bias + i);
  if (threshold < 0) return { kind: "ordinal", bias, threshold: 0, bump: 0 };
  const bump = bytes[threshold] - bias - threshold;
  if (bump > 0 && bytes.slice(threshold).every((byte, i) => byte === bias + threshold + i + bump))
    return { kind: "ordinal", bias, threshold, bump };
  return undefined;
}
