import b from "assemblyscript/binaryen";

export function immutableConstantInput(m: b.Module, expr: number): number {
  for (let depth = 0; depth < 8 && b.getExpressionId(expr) === b.GlobalGetId; depth++) {
    const { name } = b.getExpressionInfo(expr) as b.GlobalGetInfo;
    const global = b.getGlobalInfo(m.getGlobal(name));
    if (global.mutable || !global.init) break;
    expr = global.init;
  }
  return expr;
}

/** Read the unsigned lane value of a constant integer broadcast. */
export function integerSplat(
  m: b.Module,
  expr: number,
  width: 8 | 16 | 32,
): number | undefined {
  const n = b.getExpressionInfo(immutableConstantInput(m, expr));
  if (n.id === b.ConstId) {
    const bytes = (n as b.ConstInfo).value;
    const size = width / 8;
    if (Array.isArray(bytes) && bytes.every((x, i) => x === bytes[i % size]))
      return bytes
        .slice(0, size)
        .reduce((value, byte, i) => value + byte * 2 ** (8 * i), 0);
  }
  if (
    n.id !== b.UnaryId ||
    (n as b.UnaryInfo).op !==
      (width === 8
        ? b.SplatVecI8x16
        : width === 16
          ? b.SplatVecI16x8
          : b.SplatVecI32x4)
  )
    return;
  const value = b.getExpressionInfo(immutableConstantInput(m, (n as b.UnaryInfo).value)) as b.ConstInfo;
  if (value.id === b.ConstId && typeof value.value === "number")
    return width === 32 ? value.value >>> 0 : value.value & ((1 << width) - 1);
  return undefined;
}
