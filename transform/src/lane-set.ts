type LaneBits = 16 | 32;

function varyingBits(values: number[], base: number): number | undefined {
  const varied = values.reduce((mask, value) => mask | (value ^ base), 0);
  let remaining = varied;
  for (let count = 1; count < values.length; count *= 2) {
    if (!remaining) return;
    remaining &= remaining - 1;
  }
  return remaining === 0 ? varied >>> 0 : undefined;
}

function packedSet(values: number[], mask: number, full: number) {
  const varying = varyingBits(values, values[0]);
  if (varying !== undefined) {
    const fixed = (mask & ~varying) >>> 0;
    return fixed ? { fixed, expected: (values[0] & fixed) >>> 0, bias: 0 } : undefined;
  }
  // Expand a small existing mask before trying wrapping translations.
  // Otherwise a carry through an ignored bit could change membership.
  const expanded = values.slice();
  for (let bits = (full ^ mask) >>> 0; bits; bits &= bits - 1) {
    if (expanded.length >= 16) return;
    const bit = bits & -bits;
    expanded.push(...expanded.map(value => (value | bit) >>> 0));
  }
  for (const bias of expanded) {
    const shifted = expanded.map(value => ((value - bias) & full) >>> 0);
    const varying = varyingBits(shifted, 0);
    if (varying !== undefined) {
      const fixed = (full & ~varying) >>> 0;
      if (fixed) return { fixed, expected: 0, bias };
    }
  }
  return undefined;
}

/** Recognize one masked equality, optionally with one distinct literal. */
export function planLaneSet(bits: LaneBits, mask: number, members: number[], comparisons: number) {
  const full = 2 ** bits - 1;
  const powerOfTwo = (n: number) => n > 0 && (n & (n - 1)) === 0;
  const choices = powerOfTwo(members.length) ? [-1] :
    powerOfTwo(members.length - 1) ? members.map((_, i) => i) : [];
  for (const skip of choices) {
    const group = skip < 0 ? members : members.filter((_, i) => i !== skip);
    const plan = packedSet(group, mask, full);
    if (!plan) continue;
    const cost = 1 + Number(plan.bias !== 0) + Number(plan.fixed !== full) +
      (skip < 0 ? 0 : 2 + Number(mask !== full));
    if (cost < 2 * comparisons - 1 + Number(mask !== full)) {
      return { ...plan, extra: skip < 0 ? undefined : members[skip] };
    }
  }
  return undefined;
}
