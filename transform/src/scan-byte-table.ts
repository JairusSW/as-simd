import b from "assemblyscript/binaryen";
import { compareByte } from "./byte-set.js";
import { integerSplat } from "./integer-splat.js";

const bitwise = new Map<number, (a: number, c: number) => number>([
  [b.AndVec128, (a, c) => a & c], [b.OrVec128, (a, c) => a | c],
  [b.XorVec128, (a, c) => a ^ c], [b.AndNotVec128, (a, c) => a & ~c],
]);

/** The counted scan has already proved that loads and local reads name
 * the same vector. Interpret only operations that stay within each byte. */
export function scanByteTable(m: b.Module, predicates: readonly number[]) {
  let operations = 0;
  const input = Uint8Array.from({ length: 256 }, (_, byte) => byte);
  function evaluate(expr: number): Uint8Array | undefined {
    const info = b.getExpressionInfo(expr);
    const constant = integerSplat(m, expr, 8);
    if (constant !== undefined) return new Uint8Array(256).fill(constant);
    if (info.id === b.LoadId || info.id === b.LocalGetId || info.id === b.LocalSetId) return input;
    if (info.id === b.UnaryId && (info as b.UnaryInfo).op === b.NotVec128) {
      operations++;
      return evaluate((info as b.UnaryInfo).value)?.map(byte => ~byte);
    }
    if (info.id !== b.BinaryId) return;
    const { op, left, right } = info as b.BinaryInfo;
    operations++;
    if (op === b.SwizzleVecI8x16) {
      const table = b.getExpressionInfo(left) as b.ConstInfo;
      if (table.id !== b.ConstId || !Array.isArray(table.value)) return;
      const bytes = table.value as number[];
      return evaluate(right)?.map(byte => byte < 16 ? bytes[byte] : 0);
    }
    const test = compareByte.get(op);
    const combine = bitwise.get(op);
    if (!test && !combine) return;
    const a = evaluate(left), c = a && evaluate(right);
    if (!a || !c) return;
    return test ? a.map((byte, i) => test(byte, c[i]) ? 255 : 0) :
      a.map((byte, i) => combine!(byte, c[i]));
  }

  const low = Array<number>(16).fill(0), high = Array<number>(16).fill(0);
  const masks: number[] = [];
  let nextBit = 1;
  for (const predicate of predicates) {
    const values = evaluate(predicate);
    if (!values || values.some(value => value !== 0 && value !== 255)) return;
    // Each distinct nonempty row gets its own bit. The intersection of
    // the two lookup results permits only the bytes in that rectangle.
    const rows = new Map<number, number>();
    let mask = 0;
    for (let hi = 0; hi < 16; hi++) {
      let row = 0;
      for (let lo = 0; lo < 16; lo++) if (values[(hi << 4) | lo]) row |= 1 << lo;
      if (!row) continue;
      let bit = rows.get(row);
      if (bit === undefined) {
        if (nextBit === 256) return;
        bit = nextBit;
        nextBit <<= 1;
        rows.set(row, bit);
        for (let lo = 0; lo < 16; lo++) if (row & (1 << lo)) low[lo] |= bit;
        mask |= bit;
      }
      high[hi] |= bit;
    }
    masks.push(mask);
  }
  if (operations < 6 + 2 * masks.length) return;
  return { low, high, masks };
}
