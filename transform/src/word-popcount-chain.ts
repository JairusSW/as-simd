import {
  BlockStatement, CallExpression, CommonFlags, Expression, ExpressionStatement,
  FunctionDeclaration, IdentifierExpression, IntegerLiteralExpression, VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { simpleType, walk } from "./source-tree.js";

type Operation = (call: CallExpression) => string | undefined;
type Resolve = (input: Expression) => Expression;

export function groupedWordPopcount(expr: Expression, lane: Operation, resolve: Resolve = input => input) {
  const words = resolve(expr);
  if (!(words instanceof CallExpression) || words.args.length !== 1 ||
      !/^extadd_pairwise<[iu]16>$/.test(lane(words) ?? "")) return;
  const pairs = resolve(words.args[0]);
  if (!(pairs instanceof CallExpression) || pairs.args.length !== 1 ||
      !/^extadd_pairwise<[iu]8>$/.test(lane(pairs) ?? "")) return;
  const bytes = resolve(pairs.args[0]);
  if (bytes instanceof CallExpression && bytes.args.length === 1 && lane(bytes) === "popcnt<i8>")
    return { words, pairs, input: bytes.args[0], bytes };
  return undefined;
}

/** Sink adjacent, fully consumed intermediate values into a bitmap store. */
export function exposeWordPopcountChains(fn: FunctionDeclaration, lane: Operation, vector: Operation,
  shift: Operation, wideCounts: boolean): Map<CallExpression, Expression> {
  const wide = new Map<CallExpression, Expression>();
  if (!(fn.body instanceof BlockStatement)) return wide;
  const references = new Map<string, number>();
  const destinations = new Set(fn.signature.parameters.filter(p => simpleType(p.type, "usize")).map(p => p.name.text));
  const locals = new Set(fn.signature.parameters.map(p => p.name.text));
  let nested = false;
  walk(fn.body, node => {
    if (node instanceof FunctionDeclaration) nested = true;
    if (node instanceof VariableStatement) for (const decl of node.declarations) {
      destinations.delete(decl.name.text);
      locals.add(decl.name.text);
    }
    if (node instanceof IdentifierExpression)
      references.set(node.text, (references.get(node.text) ?? 0) + 1);
  });
  if (nested) return wide;
  walk(fn.body, node => {
    if (!(node instanceof BlockStatement)) return;
    const { statements } = node;
    for (let index = 1; index < statements.length; index++) {
      const statement = statements[index];
      const store = statement instanceof ExpressionStatement && statement.expression;
      // The destination is a plain read. Evaluating it before the sunk
      // operations can neither trap nor change the input or scratch state.
      if (!(store instanceof CallExpression) || vector(store) !== "store" ||
          store.args.length !== 2 || !(store.args[0] instanceof IdentifierExpression) ||
          !destinations.has(store.args[0].text)) continue;
      let start = index;
      const resolve = (input: Expression, uses = 1): Expression => {
        if (!(input instanceof IdentifierExpression) || references.get(input.text) !== uses + 1) return input;
        const previous = statements[start - 1];
        if (!(previous instanceof VariableStatement) || previous.declarations.length !== 1) return input;
        const [decl] = previous.declarations;
        if (decl.name.text !== input.text || !(decl.flags & CommonFlags.Const) || !decl.initializer ||
            (decl.type && !simpleType(decl.type, "v128"))) return input;
        start--;
        return decl.initializer;
      };
      const result = store.args[1];
      let count = groupedWordPopcount(result, lane, resolve);
      if (count && start !== index) {
        store.args[1] = count.words;
        count.words.args[0] = count.pairs;
        count.pairs.args[0] = count.bytes;
      } else {
        start = index;
        if (!wideCounts) continue;
        if (!(result instanceof CallExpression) || vector(result) !== "and" || result.args.length !== 2) continue;
        const add = resolve(result.args[0]), mask = result.args[1];
        if (!(add instanceof CallExpression) || lane(add) !== "add<i64>" || add.args.length !== 2 ||
            !(mask instanceof CallExpression) || lane(mask) !== "splat<i64>" || mask.args.length !== 1 ||
            !(mask.args[0] instanceof IntegerLiteralExpression) || i64_to_f64(mask.args[0].value) !== 0xffffffff) continue;
        const [words, down] = add.args;
        if (!(words instanceof IdentifierExpression) || !(down instanceof CallExpression) ||
            shift(down) !== "shr<u64>" || !(down.args[0] instanceof IdentifierExpression) ||
            down.args[0].text !== words.text || !(down.args[1] instanceof IntegerLiteralExpression) ||
            i64_to_f64(down.args[1].value) !== 32) continue;
        count = groupedWordPopcount(resolve(words, 2), lane, resolve);
        if (!count || !(count.input instanceof IdentifierExpression) || !locals.has(count.input.text) ||
            start === index) continue;
        // The repeated tree has a plain vector read as its only input.
        // It remains equivalent if the regular word lowering declines it.
        result.args[0] = add;
        add.args[0] = down.args[0] = count.words;
        count.words.args[0] = count.pairs;
        count.pairs.args[0] = count.bytes;
        wide.set(result, count.input);
      }
      statements.splice(start, index - start);
      index = start;
    }
  });
  return wide;
}
