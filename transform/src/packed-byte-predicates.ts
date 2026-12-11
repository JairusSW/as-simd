import b from "assemblyscript/binaryen";
import { integerConstantValue } from "./swar.js";

type ByteFunction = { values: number[]; offset?: number };
const inputs = Array.from({ length: 256 }, (_, byte) => byte);

// An expression represents a function of one input byte only if all its
// operations are byte-local. Check arithmetic pointwise for carry or borrow.
export function packedBytePredicate(masks: readonly number[]): Set<number> | undefined {
  const temps = new Map<number, ByteFunction>();
  let budget = 256;

  function evaluate(expr: number): ByteFunction | undefined {
    if (--budget < 0) return;
    const info = b.getExpressionInfo(expr);
    if (info.type !== b.i64) return;
    switch (info.id) {
      case b.ConstId: {
        const value = integerConstantValue(expr, 64);
        if (value === null) return;
        const byte = value & 255n;
        if (value !== byte * 0x0101010101010101n) return;
        return { values: inputs.map(() => Number(byte)) };
      }
      case b.LoadId: {
        const load = info as b.LoadInfo;
        // The caller proves both loads use the same indexed address.
        if (load.bytes !== 8 || load.isAtomic || (load.offset !== 0 && load.offset !== 8)) return;
        return { values: inputs, offset: load.offset };
      }
      case b.LocalSetId: {
        const tee = info as b.LocalSetInfo;
        const fn = evaluate(tee.value);
        if (fn) temps.set(tee.index, fn);
        return fn;
      }
      case b.LocalGetId:
        return temps.get((info as b.LocalGetInfo).index);
      case b.BinaryId: {
        const { left, right, op } = info as b.BinaryInfo;
        if (op !== b.AndInt64 && op !== b.OrInt64 && op !== b.XorInt64 &&
            op !== b.AddInt64 && op !== b.SubInt64) return;
        const a = evaluate(left);
        const d = evaluate(right);
        if (!a || !d || (a.offset !== undefined && d.offset !== undefined && a.offset !== d.offset)) return;
        const values = a.values.map((x, i) => {
          const y = d.values[i];
          if (op === b.AndInt64) return x & y;
          if (op === b.OrInt64) return x | y;
          if (op === b.XorInt64) return x ^ y;
          return op === b.AddInt64 ? x + y : x - y;
        });
        if (values.some(x => x < 0 || x > 255)) return;
        return { values, offset: a.offset ?? d.offset };
      }
      default:
        return;
    }
  }

  const first = evaluate(masks[0]);
  const second = evaluate(masks[1]);
  if (first?.offset === undefined || second?.offset === undefined || first.offset === second.offset ||
      !first.values.every((value, i) => value === second.values[i] && (value === 0 || value === 128))) return;
  return new Set(inputs.filter(byte => first.values[byte] === 128));
}
