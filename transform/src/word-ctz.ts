import b from "assemblyscript/binaryen";

const raw = b as unknown as {
  _BinaryenFunctionAddVar(func: number, type: number): number;
};

/** Lower ctz to instructions that ARM64 V8 can emit inline. */
export function inlineCtz(m: b.Module, func: number, word: number, width: 32 | 64): number {
  const type = width === 32 ? b.i32 : b.i64;
  const integer = width === 32 ? m.i32 : m.i64;
  let value = word;
  let repeat: number;
  const kind = b.getExpressionId(word);
  if (kind === b.LocalGetId || kind === b.ConstId) repeat = m.copyExpression(word);
  else {
    const slot = raw._BinaryenFunctionAddVar(func, type);
    value = m.local.tee(slot, word, type);
    repeat = m.local.get(slot, type);
  }
  // Below the first set bit, x - 1 has ones and x has zeros. An
  // empty input produces all ones, so width - clz returns the width.
  const trailing = integer.and(integer.sub(value, integer.const(1)), integer.xor(repeat, integer.const(-1)));
  return integer.sub(integer.const(width), integer.clz(trailing));
}
