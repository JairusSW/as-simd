import b from "assemblyscript/binaryen";

/** Read the unsigned lane value of a constant byte or halfword broadcast. */
export function integerSplat(
  m: b.Module,
  expr: number,
  width: 8 | 16,
): number | undefined {
  let n = b.getExpressionInfo(expr);
  if (n.id === b.GlobalGetId) {
    const g = b.getGlobalInfo(m.getGlobal((n as b.GlobalGetInfo).name));
    if (g.mutable || !g.init) return;
    n = b.getExpressionInfo(g.init);
  }
  if (n.id === b.ConstId) {
    const bytes = (n as b.ConstInfo).value;
    const size = width / 8;
    if (Array.isArray(bytes) && bytes.every((x, i) => x === bytes[i % size]))
      return width === 8 ? bytes[0] : bytes[0] | (bytes[1] << 8);
  }
  if (
    n.id !== b.UnaryId ||
    (n as b.UnaryInfo).op !== (width === 8 ? b.SplatVecI8x16 : b.SplatVecI16x8)
  )
    return;
  const value = b.getExpressionInfo((n as b.UnaryInfo).value) as b.ConstInfo;
  if (value.id === b.ConstId && typeof value.value === "number")
    return value.value & ((1 << width) - 1);
  return undefined;
}
