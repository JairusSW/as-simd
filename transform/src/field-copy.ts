import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";

export class FieldAccessors {
  readonly reads = new Map<string, number>();
  readonly writes = new Map<string, number>();
}

// A GC-rooted call argument can be removed only if its saved local is private
// to that argument. Unknown instructions may read locals, so keep the box.
class FunctionUses {
  locals = new Map<number, number>();
  stackReads = 0;
  stackWrites = 0;
  calls = 0;
}

const stackPointer = "~lib/memory/__stack_pointer";

function countReads(expr: number, uses: FunctionUses): boolean {
  if (!expr) return true;
  let info: b.ExpressionInfo;
  try {
    info = b.getExpressionInfo(expr);
  } catch {
    return false;
  }
  const scan = (child: number) => countReads(child, uses);
  switch (info.id) {
    case b.LocalGetId: {
      const { index } = info as b.LocalGetInfo;
      uses.locals.set(index, (uses.locals.get(index) ?? 0) + 1);
      return true;
    }
    case b.BlockId:
      return (info as b.BlockInfo).children.every(scan);
    case b.LoopId:
      return scan((info as b.LoopInfo).body);
    case b.IfId: {
      const n = info as b.IfInfo;
      return scan(n.condition) && scan(n.ifTrue) && scan(n.ifFalse);
    }
    case b.BreakId: {
      const n = info as b.BreakInfo;
      return scan(n.condition) && scan(n.value);
    }
    case b.BinaryId: {
      const n = info as b.BinaryInfo;
      return scan(n.left) && scan(n.right);
    }
    case b.StoreId: {
      const n = info as b.StoreInfo;
      return scan(n.ptr) && scan(n.value);
    }
    case b.CallId:
      uses.calls++;
      return (info as b.CallInfo).operands.every(scan);
    case b.LoadId:
      return scan((info as b.LoadInfo).ptr);
    case b.GlobalSetId: {
      const set = info as b.GlobalSetInfo;
      if (set.name === stackPointer) uses.stackWrites++;
      return scan(set.value);
    }
    case b.LocalSetId:
    case b.UnaryId:
    case b.ReturnId:
    case b.DropId:
      return scan((info as b.UnaryInfo).value);
    case b.GlobalGetId:
      if ((info as b.GlobalGetInfo).name === stackPointer) uses.stackReads++;
      return true;
    case b.ConstId:
    case b.NopId:
    case b.UnreachableId:
    case b.MemorySizeId:
      return true;
    default:
      return false;
  }
}

export class FieldCopies extends ExpressionRewriter {
  private readonly uses = new Map<number, FunctionUses>();
  constructor(
    m: b.Module,
    private readonly accessors: FieldAccessors,
  ) {
    super(m);
  }

  private functionUses(): FunctionUses {
    let uses = this.uses.get(this.currentFunction);
    if (!uses) {
      uses = new FunctionUses();
      if (!countReads(b.getFunctionInfo(this.currentFunction).body, uses))
        uses.locals.clear();
      this.uses.set(this.currentFunction, uses);
    }
    return uses;
  }

  // asc initializes the only root slot to null on entry. When the getter,
  // setter and stack check are all calls in the function, the slot remains
  // empty after fusion. Retain the stack check itself and its frame.
  private emptyRoot(save: b.StoreInfo): boolean {
    const uses = this.functionUses();
    if (
      uses.calls !== 3 ||
      uses.stackWrites !== 2 ||
      uses.stackReads !== 4 ||
      save.offset !== 0
    )
      return false;
    const body = b.getExpressionInfo(
      b.getFunctionInfo(this.currentFunction).body,
    ) as b.BlockInfo;
    if (body.id !== b.BlockId || body.children.length < 4) return false;
    const setup = b.getExpressionInfo(body.children[0]) as b.BlockInfo;
    const init = b.getExpressionInfo(body.children[1]) as b.StoreInfo;
    if (
      setup.id !== b.BlockId ||
      setup.children.length !== 2 ||
      init.id !== b.StoreId ||
      init.bytes !== 4 ||
      init.offset !== 0 ||
      init.isAtomic
    )
      return false;
    const adjusts = (expr: number, op: number) => {
      const set = b.getExpressionInfo(expr) as b.GlobalSetInfo;
      if (set.id !== b.GlobalSetId || set.name !== stackPointer) return false;
      const step = b.getExpressionInfo(set.value) as b.BinaryInfo;
      if (step.id !== b.BinaryId || step.op !== op) return false;
      const sp = b.getExpressionInfo(step.left) as b.GlobalGetInfo;
      const delta = b.getExpressionInfo(step.right) as b.ConstInfo;
      return (
        sp.id === b.GlobalGetId &&
        sp.name === stackPointer &&
        delta.id === b.ConstId &&
        delta.value === 4
      );
    };
    if (
      !adjusts(setup.children[0], b.SubInt32) ||
      !adjusts(body.children[body.children.length - 1], b.AddInt32)
    )
      return false;
    const check = b.getExpressionInfo(setup.children[1]) as b.CallInfo;
    const ptr = b.getExpressionInfo(init.ptr) as b.GlobalGetInfo;
    const zero = b.getExpressionInfo(init.value) as b.ConstInfo;
    return (
      check.id === b.CallId &&
      check.target === "~stack_check" &&
      ptr.id === b.GlobalGetId &&
      ptr.name === stackPointer &&
      zero.id === b.ConstId &&
      zero.value === 0
    );
  }

  protected rewrite(expr: number): number {
    if (b.getExpressionId(expr) !== b.CallId) return expr;
    const dst = b.getExpressionInfo(expr) as b.CallInfo;
    const write = this.accessors.writes.get(dst.target);
    if (write === undefined || dst.operands.length !== 2 || dst.isReturn)
      return expr;
    const arg = dst.operands[1];
    let source = arg;
    let root: b.StoreInfo | undefined;
    if (b.getExpressionId(arg) === b.BlockId) {
      const children = (b.getExpressionInfo(arg) as b.BlockInfo).children;
      if (children.length !== 3) return expr;
      const temp = b.getExpressionInfo(children[0]) as b.LocalSetInfo;
      const save = b.getExpressionInfo(children[1]) as b.StoreInfo;
      const value = b.getExpressionInfo(children[2]) as b.LocalGetInfo;
      if (
        temp.id !== b.LocalSetId ||
        temp.isTee ||
        save.id !== b.StoreId ||
        save.isAtomic ||
        save.bytes !== 4 ||
        value.id !== b.LocalGetId ||
        value.index !== temp.index
      )
        return expr;
      const stack = b.getExpressionInfo(save.ptr) as b.GlobalGetInfo;
      const saved = b.getExpressionInfo(save.value) as b.LocalGetInfo;
      if (
        stack.id !== b.GlobalGetId ||
        stack.name !== stackPointer ||
        saved.id !== b.LocalGetId ||
        saved.index !== temp.index ||
        this.functionUses().locals.get(temp.index) !== 2
      )
        return expr;
      root = save;
      source = temp.value;
    }
    if (b.getExpressionId(source) !== b.CallId) return expr;
    const src = b.getExpressionInfo(source) as b.CallInfo;
    const read = this.accessors.reads.get(src.target);
    if (
      read === undefined ||
      src.operands.length !== 1 ||
      src.isReturn ||
      read > 0xfffffff7 ||
      write > 0xfffffff7
    )
      return expr;

    const m = this.module;
    const raw = b as unknown as {
      _BinaryenFunctionAddVar(f: number, t: number): number;
    };
    const local = (type: number) =>
      raw._BinaryenFunctionAddVar(this.currentFunction, type);
    const d = local(b.i32),
      s = local(b.i32),
      lo = local(b.i64),
      hi = local(b.i64);
    const ptr = (index: number) => m.local.get(index, b.i32);
    // Snapshot both words before writing. On private memory the high store
    // checks the entire destination span before the low store can change it.
    const steps = [
      m.local.set(d, dst.operands[0]),
      m.local.set(s, src.operands[0]),
      m.local.set(lo, m.i64.load(read, 1, ptr(s))),
      m.local.set(hi, m.i64.load(read + 8, 1, ptr(s))),
    ];
    if (
      root &&
      (process.env["AS_SIMD_FIELD_COPIES"] === "clear" || !this.emptyRoot(root))
    )
      steps.push(
        m.i32.store(root.offset, root.align, root.ptr, m.i32.const(0)),
      );
    steps.push(
      m.i64.store(write + 8, 1, ptr(d), m.local.get(hi, b.i64)),
      m.i64.store(write, 1, ptr(d), m.local.get(lo, b.i64)),
    );
    return m.block(null, steps);
  }
}
