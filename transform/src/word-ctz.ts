import b from "assemblyscript/binaryen";

const raw = b as unknown as {
  _BinaryenFunctionAddVar(func: number, type: number): number;
};

/** Lower i64.ctz to instructions that ARM64 V8 can emit inline. */
export function inlineCtz64(m: b.Module, func: number, word: number): number {
  let value = word;
  let repeat: number;
  const kind = b.getExpressionId(word);
  if (kind === b.LocalGetId || kind === b.ConstId) repeat = m.copyExpression(word);
  else {
    const slot = raw._BinaryenFunctionAddVar(func, b.i64);
    value = m.local.tee(slot, word, b.i64);
    repeat = m.local.get(slot, b.i64);
  }
  // Below the first set bit, x - 1 has ones and x has zeros. An
  // empty input produces all ones, so 64 - clz returns 64 as well.
  const trailing = m.i64.and(m.i64.sub(value, m.i64.const(1)), m.i64.xor(repeat, m.i64.const(-1)));
  return m.i64.sub(m.i64.const(64), m.i64.clz(trailing));
}
