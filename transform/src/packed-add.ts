/** Each operand holds two independent wrapping i32 lanes. */
export function packedAdd32(words: string[], carry: boolean): string {
  const low = words.map((word) => `u32(${word})`).join(" + ");
  if (!carry) {
    const high = words
      .map((word) => `(${word} & 0xffffffff00000000)`)
      .join(" + ");
    return `u64(${low}) | (${high})`;
  }
  // The widened low sum contains exactly the carry into the upper word.
  // Remove it from the full-width sum, including the two-carry ternary case.
  const widened = words.map((word) => `(${word} & 0xffffffff)`).join(" + ");
  return `(${words.join(" + ")}) - ((${widened}) & 0xffffffff00000000)`;
}
