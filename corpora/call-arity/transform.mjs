import { Transform } from "assemblyscript/dist/transform.js";
import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "../../transform/lib/visitor.js";

const arityGlobal = "~argumentsLength";
function pure(x) {
  if (!x) return true;
  const n = b.getExpressionInfo(x);
  switch (n.id) {
    case b.ConstId:
    case b.LocalGetId:
    case b.GlobalGetId:
      return true;
    case b.LoadId:
      return pure(n.ptr);
    case b.UnaryId:
      return pure(n.value);
    case b.BinaryId:
      return pure(n.left) && pure(n.right);
    default:
      return false;
  }
}

// Find the first relevant operation in evaluation order. Stop at writes,
// calls and nontrivial control paths rather than propagating state across them.
function first(x, predicate) {
  if (!x) return 0;
  const n = b.getExpressionInfo(x);
  if (predicate(n)) return x;
  switch (n.id) {
    case b.BlockId:
      for (const child of n.children) {
        const hit = first(child, predicate);
        if (hit) return hit;
        const item = b.getExpressionInfo(child);
        if (!(item.id === b.LocalSetId && pure(item.value)) && !pure(child))
          break;
      }
      return 0;
    case b.SwitchId:
      return pure(n.value) ? first(n.condition, predicate) : 0;
    case b.IfId:
      return first(n.condition, predicate);
    case b.LocalSetId:
    case b.DropId:
    case b.UnaryId:
    case b.ReturnId:
      return first(n.value, predicate);
    case b.BinaryId:
      return (
        first(n.left, predicate) ||
        (pure(n.left) ? first(n.right, predicate) : 0)
      );
    default:
      return 0;
  }
}

class Sites extends ExpressionRewriter {
  calls = new Map();
  rewrite(x) {
    if (b.getExpressionId(x) !== b.BlockId) return x;
    const { children } = b.getExpressionInfo(x);
    for (let i = 1; i < children.length; i++) {
      const set = b.getExpressionInfo(children[i - 1]);
      if (
        set.id !== b.GlobalSetId ||
        set.name !== arityGlobal ||
        b.getExpressionId(set.value) !== b.ConstId
      )
        continue;
      const call = first(
        children[i],
        (n) =>
          n.id === b.CallId &&
          !n.isReturn &&
          n.target.endsWith("@varargs") &&
          n.operands.every(pure),
      );
      if (call) this.calls.set(call, b.getExpressionInfo(set.value).value);
    }
    return x;
  }
}
class Substitute extends ExpressionRewriter {
  replacement = new Map();
  rewrite(x) {
    return this.replacement.get(x) ?? x;
  }
}

export default class Arity extends Transform {
  afterCompile(m) {
    const read = new Sites(m);
    read.run();
    const redirect = new Substitute(m);
    const clones = new Map();
    for (const [call, arity] of read.calls) {
      const n = b.getExpressionInfo(call);
      const key = n.target + "~as-simd-arity-" + arity;
      if (!clones.has(key)) {
        if (m.getFunction(key)) continue;
        const f = b.getFunctionInfo(m.getFunction(n.target));
        // Only specialize the entry dispatch. Later reads might follow a nested call.
        const query = (y) => y.id === b.GlobalGetId && y.name === arityGlobal;
        if (!first(f.body, query)) continue;
        clones.set(key, { f, arity, query });
      }
      redirect.replacement.set(call, m.call(key, n.operands, n.type));
    }
    redirect.run();
    for (const [name, { f, arity, query }] of clones) {
      const body = m.copyExpression(f.body);
      const adjust = new Substitute(m);
      adjust.replacement.set(first(body, query), m.i32.const(arity));
      m.addFunction(name, f.params, f.results, f.vars, adjust.visit(body));
    }
    console.error(
      "Specialized",
      redirect.replacement.size,
      "direct calls in",
      clones.size,
      "arity variants",
    );
  }
}
