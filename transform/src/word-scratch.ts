import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";

const raw = b as unknown as {
  _BinaryenFunctionAddVar(fn: number, type: number): number;
};

const pureIntegerBinary = new Set([
  b.AddInt32,
  b.SubInt32,
  b.MulInt32,
  b.AndInt32,
  b.OrInt32,
  b.XorInt32,
  b.ShlInt32,
  b.ShrUInt32,
  b.ShrSInt32,
  b.RotLInt32,
  b.RotRInt32,
  b.AddInt64,
  b.SubInt64,
  b.MulInt64,
  b.AndInt64,
  b.OrInt64,
  b.XorInt64,
  b.ShlInt64,
  b.ShrUInt64,
  b.ShrSInt64,
  b.RotLInt64,
  b.RotRInt64,
]);

// Binaryen reuses opcode numbers between expression kinds.
const pureIntegerUnary = new Set([
  b.ExtendSInt32,
  b.ExtendUInt32,
  b.WrapInt64,
]);

// WebAssembly floating-point arithmetic and bitcasts are total. Converting
// floats to integers can trap, so those instructions are outside this set.
const pureFloatBinary = new Set([
  b.AddFloat32, b.SubFloat32, b.MulFloat32, b.DivFloat32,
  b.AddFloat64, b.SubFloat64, b.MulFloat64, b.DivFloat64,
  b.MinFloat32, b.MaxFloat32, b.CopySignFloat32,
  b.MinFloat64, b.MaxFloat64, b.CopySignFloat64,
  b.EqFloat32, b.NeFloat32, b.LtFloat32, b.LeFloat32, b.GtFloat32, b.GeFloat32,
  b.EqFloat64, b.NeFloat64, b.LtFloat64, b.LeFloat64, b.GtFloat64, b.GeFloat64,
]);

const pureFloatUnary = new Set([
  b.AbsFloat32, b.NegFloat32, b.SqrtFloat32,
  b.AbsFloat64, b.NegFloat64, b.SqrtFloat64,
  b.CeilFloat32, b.FloorFloat32, b.TruncFloat32, b.NearestFloat32,
  b.CeilFloat64, b.FloorFloat64, b.TruncFloat64, b.NearestFloat64,
  b.ReinterpretFloat32, b.ReinterpretFloat64, b.ReinterpretInt32, b.ReinterpretInt64,
  b.ConvertSInt32ToFloat32, b.ConvertSInt32ToFloat64, b.ConvertUInt32ToFloat32, b.ConvertUInt32ToFloat64,
  b.ConvertSInt64ToFloat32, b.ConvertSInt64ToFloat64, b.ConvertUInt64ToFloat32, b.ConvertUInt64ToFloat64,
  b.PromoteFloat32, b.DemoteFloat64,
]);

function privateWords(m: b.Module, accept: (name: string) => boolean): Set<string> {
  const exports = new Set<string>();
  for (let i = 0; i < m.getNumExports(); i++)
    exports.add(b.getExportInfo(m.getExportByIndex(i)).value);
  const words = new Set<string>();
  for (let i = 0; i < m.getNumGlobals(); i++) {
    const word = b.getGlobalInfo(m.getGlobalByIndex(i));
    if (word.type === b.i64 && word.mutable && word.init && !exports.has(word.name) && accept(word.name))
      words.add(word.name);
  }
  return words;
}

const sharedState = (m: b.Module) =>
  !!(m.getFeatures() & (b.Features.MultiMemory | b.Features.SharedEverything)) ||
  (m.hasMemory() && m.getMemoryInfo().shared);

/** Scratch state fits in a local when every global read follows a write in
 * the same straight-line region of its own function. A caller or another
 * export then cannot read the value across a call, return, or trap. */
export function privatizeWordScratch(m: b.Module): number {
  if (sharedState(m)) return 0;
  const words = privateWords(m, name => /\/__as_simd_(?:v128|i8x16|i16x8|i32x4|i64x2)_hi$/.test(name));
  if (!words.size) return 0;
  const written = new Set<string>();
  function inspect(expr: number): void {
    if (!expr || !words.size) return;
    const kind = b.getExpressionId(expr);
    // Binaryen's JS wrapper has no expression-info decoder for nop.
    if (kind === b.NopId) return;
    if (kind === b.UnreachableId) {
      written.clear();
      return;
    }
    const n = b.getExpressionInfo(expr);
    switch (n.id) {
      case b.ConstId:
      case b.LocalGetId:
      case b.MemorySizeId:
        return;
      case b.GlobalGetId: {
        const { name } = n as b.GlobalGetInfo;
        if (!written.has(name)) words.delete(name);
        return;
      }
      case b.GlobalSetId: {
        const { name, value } = n as b.GlobalSetInfo;
        inspect(value);
        if (words.has(name)) written.add(name);
        return;
      }
      case b.UnaryId:
      case b.DropId:
      case b.LocalSetId:
        inspect((n as b.UnaryInfo | b.DropInfo | b.LocalSetInfo).value);
        return;
      case b.BinaryId: {
        const { left, right } = n as b.BinaryInfo;
        inspect(left);
        inspect(right);
        return;
      }
      case b.SelectId: {
        const { ifTrue, ifFalse, condition } = n as b.SelectInfo;
        inspect(ifTrue);
        inspect(ifFalse);
        inspect(condition);
        return;
      }
      case b.LoadId:
        inspect((n as b.LoadInfo).ptr);
        return;
      case b.StoreId: {
        const { ptr, value } = n as b.StoreInfo;
        inspect(ptr);
        inspect(value);
        return;
      }
      case b.BlockId: {
        const { name, children } = n as b.BlockInfo;
        if (name) written.clear();
        children.forEach(inspect);
        if (name) written.clear();
        return;
      }
      case b.IfId: {
        const { condition, ifTrue, ifFalse } = n as b.IfInfo;
        inspect(condition);
        written.clear();
        inspect(ifTrue);
        written.clear();
        inspect(ifFalse);
        break;
      }
      case b.LoopId:
        written.clear();
        inspect((n as b.LoopInfo).body);
        break;
      case b.CallId:
      case b.CallIndirectId: {
        const call = n as b.CallInfo | b.CallIndirectInfo;
        call.operands.forEach(inspect);
        if (call.id === b.CallIndirectId) inspect((call as b.CallIndirectInfo).target);
        break;
      }
      case b.ReturnId:
        inspect((n as b.ReturnInfo).value);
        break;
      case b.BreakId:
      case b.SwitchId: {
        const branch = n as b.BreakInfo | b.SwitchInfo;
        inspect(branch.value);
        inspect(branch.condition);
        break;
      }
      case b.MemoryCopyId: {
        const { dest, source, size } = n as b.MemoryCopyInfo;
        inspect(dest);
        inspect(source);
        inspect(size);
        return;
      }
      case b.MemoryFillId: {
        const { dest, value, size } = n as b.MemoryFillInfo;
        inspect(dest);
        inspect(value);
        inspect(size);
        return;
      }
      case b.MemoryGrowId:
        inspect((n as b.MemoryGrowInfo).delta);
        return;
      default:
        // An opaque expression could read a candidate or branch around a write.
        words.clear();
        return;
    }
    written.clear();
  }
  try {
    for (let i = 0; i < m.getNumFunctions() && words.size; i++) {
      written.clear();
      inspect(b.getFunctionInfo(m.getFunctionByIndex(i)).body);
    }
  } catch {
    return 0;
  }
  if (!words.size) return 0;

  let rewrites = 0;
  class Replace extends ExpressionRewriter {
    private readonly slots = new Map<string, number>();
    runFunction(fn: number): void {
      this.slots.clear();
      super.runFunction(fn);
    }
    protected rewrite(expr: number): number {
      const id = b.getExpressionId(expr);
      if (id !== b.GlobalGetId && id !== b.GlobalSetId) return expr;
      const n = b.getExpressionInfo(expr) as b.GlobalGetInfo | b.GlobalSetInfo;
      if (!words.has(n.name)) return expr;
      let slot = this.slots.get(n.name);
      if (slot === undefined) {
        slot = raw._BinaryenFunctionAddVar(this.currentFunction, b.i64);
        this.slots.set(n.name, slot);
      }
      rewrites++;
      return id === b.GlobalGetId ? m.local.get(slot, b.i64) :
        m.local.set(slot, (n as b.GlobalSetInfo).value);
    }
  }
  new Replace(m).run();
  return rewrites;
}

/**
 * Put overwritten scratch values and their readers in locals. The last
 * definition before a call, trap, or control-flow edge remains visible in the
 * global. This also handles scratch words with live reads in other functions.
 */
export function localizeWordScratch(m: b.Module, floating = false): number {
  if (sharedState(m)) return 0;
  const words = privateWords(m, () => true);
  if (!words.size) return 0;

  let rewrites = 0;
  for (let i = 0; i < m.getNumFunctions(); i++) {
    const fn = m.getFunctionByIndex(i);
    const pending = new Map<string, number[]>();
    const dead = new Map<number, string>();
    const visit = (expr: number): void => {
      if (!expr) return;
      const id = b.getExpressionId(expr);
      const info = () => b.getExpressionInfo(expr);
      switch (id) {
        case b.LocalGetId:
        case b.ConstId:
        case b.NopId:
          return;
        case b.GlobalGetId:
          pending.get((info() as b.GlobalGetInfo).name)?.push(expr);
          return;
        case b.GlobalSetId: {
          const { name, value } = info() as b.GlobalSetInfo;
          visit(value);
          if (!words.has(name)) return;
          for (const previous of pending.get(name) ?? [])
            dead.set(previous, name);
          pending.set(name, [expr]);
          return;
        }
        case b.BlockId: {
          const { name, children } = info() as b.BlockInfo;
          if (name) pending.clear();
          children.forEach(visit);
          if (name) pending.clear();
          return;
        }
        case b.IfId: {
          const { condition, ifTrue, ifFalse } = info() as b.IfInfo;
          visit(condition);
          pending.clear();
          visit(ifTrue);
          pending.clear();
          visit(ifFalse);
          pending.clear();
          return;
        }
        case b.LoopId:
          pending.clear();
          visit((info() as b.LoopInfo).body);
          pending.clear();
          return;
        case b.LocalSetId:
        case b.DropId:
          visit((info() as b.LocalSetInfo | b.DropInfo).value);
          return;
        case b.UnaryId: {
          const { op, value } = info() as b.UnaryInfo;
          if (pureIntegerUnary.has(op) || floating && pureFloatUnary.has(op)) visit(value);
          else pending.clear();
          return;
        }
        case b.BinaryId: {
          const { op, left, right } = info() as b.BinaryInfo;
          if (pureIntegerBinary.has(op) || floating && pureFloatBinary.has(op)) {
            visit(left);
            visit(right);
          } else pending.clear();
          return;
        }
        case b.SelectId: {
          const { ifTrue, ifFalse, condition } = info() as b.SelectInfo;
          visit(ifTrue);
          visit(ifFalse);
          visit(condition);
          return;
        }
        default:
          // Imports can re-enter the module and a trap can return control to
          // a host that later calls another export. Keep the preceding write.
          pending.clear();
      }
    };
    try {
      visit(b.getFunctionInfo(fn).body);
    } catch {
      // A Binaryen extension may present expressions that JS cannot decode.
      continue;
    }
    if (!dead.size) continue;
    const slots = new Map<string, number>();
    for (const name of new Set(dead.values()))
      slots.set(name, raw._BinaryenFunctionAddVar(fn, b.i64));
    class Replace extends ExpressionRewriter {
      protected rewrite(expr: number): number {
        const name = dead.get(expr);
        if (!name) return expr;
        const slot = slots.get(name)!;
        rewrites++;
        return b.getExpressionId(expr) === b.GlobalGetId
          ? m.local.get(slot, b.i64)
          : m.local.set(
              slot,
              (b.getExpressionInfo(expr) as b.GlobalSetInfo).value,
            );
      }
    }
    new Replace(m).runFunction(fn);
  }
  return rewrites;
}
