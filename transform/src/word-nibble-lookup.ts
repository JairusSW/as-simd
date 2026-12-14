import {
  BlockStatement, CallExpression, CommonFlags, Expression, ExpressionStatement, FunctionDeclaration,
  IdentifierExpression, Node, VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { signedDotLiteral } from "./word-halfword-dot.js";
import { simpleNibbleLookup, type SimpleNibbleLookup } from "./nibble-lookup-pattern.js";
import { simpleType, walk } from "./source-tree.js";

type Lookup = SimpleNibbleLookup | { kind: "polynomial"; coefficients: number[]; additive: boolean };

function coefficientsFor(bytes: readonly number[], additive: boolean): number[] {
  const coefficients = [...bytes];
  for (const bit of [1, 2, 4, 8])
    for (let i = 0; i < 16; i++)
      if (i & bit) coefficients[i] = additive ? coefficients[i] - coefficients[i ^ bit] :
        coefficients[i] ^ coefficients[i ^ bit];
  return coefficients;
}

function cost(coefficients: readonly number[]): number {
  return coefficients.reduce((total, value, index) => {
    if (!value) return total;
    const magnitude = Math.abs(value);
    return total + 1 + Number(index !== 0 && (magnitude & (magnitude - 1)) !== 0) + Number(value < 0);
  }, 0);
}

export function planNibbleLookup(table: Expression): Lookup | undefined {
  if (!(table instanceof CallExpression) || table.typeArguments?.length || table.args.length !== 16 ||
      !(table.expression instanceof IdentifierExpression) || table.expression.text !== "i8x16") return;
  const bytes: number[] = [];
  for (const lane of table.args) {
    const byte = signedDotLiteral(lane);
    if (byte === undefined || byte < -128 || byte > 255) return;
    bytes.push(byte & 255);
  }
  const simple = simpleNibbleLookup(bytes);
  if (simple) return simple;
  const xor = coefficientsFor(bytes, false);
  const sum = coefficientsFor(bytes, true);
  // Replace each negative term with a positive term on the complementary
  // bitplane. When the new bias is nonnegative, every partial sum is <=
  // the final byte value, so no addition can carry into another byte.
  sum[0] += sum.slice(1).reduce((bias, coefficient) => bias + Math.min(0, coefficient), 0);
  const additive = sum[0] >= 0 && cost(sum) <= cost(xor);
  return { kind: "polynomial", coefficients: additive ? sum : xor, additive };
}

const repeatedByte = (byte: number) => `u64(0x${(BigInt(byte) * 0x0101010101010101n).toString(16)})`;

export function packedNibbleLookup(plan: Lookup, input: string, name: string, bounded: boolean, shift: number): string {
  const steps: string[] = [];
  const nibbleIndex = () => shift ? `((${input} >> ${shift}) & ${repeatedByte(255 >> shift)})` :
    bounded ? input : `(${input} & 0x0f0f0f0f0f0f0f0f)`;
  let result: string;
  switch (plan.kind) {
    case "ordinal": {
      const nibble = name + "index";
      const bias = plan.bias ? " + " + repeatedByte(plan.bias) : "";
      steps.push(`const ${nibble}: u64 = ${nibbleIndex()};`);
      result = nibble + bias;
      if (plan.bump) {
        const carry = name + "carry";
        steps.push(`const ${carry}: u64 = ((${nibble} + ${repeatedByte(128 - plan.threshold)}) >> 7) & 0x0101010101010101;`);
        result += ` + ${carry} * ${plan.bump}`;
      }
      break;
    }
    case "popcount": {
      const nibble = nibbleIndex();
      const pairs = name + "pairs";
      steps.push(`const ${pairs}: u64 = ${nibble} - ((${nibble} >> 1) & 0x0505050505050505);`);
      result = `(${pairs} & 0x0303030303030303) + ((${pairs} >> 2) & 0x0303030303030303)`;
      break;
    }
    case "polynomial":
      result = polynomial(plan, input, name, shift, steps);
      break;
  }
  if (!bounded && result !== "0") {
    // The high nibble plus 127 sets each byte's sign bit iff it is nonzero.
    // No byte can carry into its neighbor. Expand the invalid sign bits.
    const invalid = name + "bad";
    steps.push(`const ${invalid}: u64 = ((((${input} >> 4) & 0x0f0f0f0f0f0f0f0f) + 0x7f7f7f7f7f7f7f7f) >> 7) & 0x0101010101010101;`);
    result = `(${result}) & ~(${invalid} * 255)`;
  }
  steps.push(`const ${name}: u64 = ${result};`);
  return steps.join(" ");
}

function polynomial({ coefficients, additive }: Extract<Lookup, { kind: "polynomial" }>,
  input: string, name: string, shift: number, steps: string[]): string {
  const products = new Map<number, string>();
  function product(bits: number): string {
    const known = products.get(bits);
    if (known) return known;
    const term = name + "p" + bits;
    const last = bits & -bits;
    const plane = bits === last
      ? `(${input} >> ${shift + Math.log2(last)}) & 0x0101010101010101`
      : `${product(bits ^ last)} & ${product(last)}`;
    steps.push(`const ${term}: u64 = ${plane};`);
    products.set(bits, term);
    return term;
  }
  const terms = coefficients.flatMap((coefficient, index) => {
    if (!coefficient) return [];
    if (!index) return [repeatedByte(coefficient)];
    // A right shift may leave some high index bits permanently zero.
    const live = index < (1 << Math.min(4, 8 - shift));
    if (!live) return coefficient < 0 ? [repeatedByte(-coefficient)] : [];
    const plane = coefficient < 0 ? `(${product(index)} ^ 0x0101010101010101)` : product(index);
    const magnitude = Math.abs(coefficient);
    // Each source byte is zero or one. Multiplying cannot carry between bytes.
    return [magnitude === 1 ? plane : `(${plane} * ${magnitude})`];
  });
  return terms.join(additive ? " + " : " ^ ") || "0";
}

type Operation = (call: CallExpression) => string | undefined;

/** Combine two private, adjacent nibble lookups into one packed byte count. */
export function foldWordNibblePopcounts(fn: FunctionDeclaration, lane: Operation, vector: Operation, shift: Operation): void {
  if (!(fn.body instanceof BlockStatement)) return;
  const uses = new Map<string, number>();
  const locals = new Set(fn.signature.parameters.map(param => param.name.text));
  let nested = false;
  walk(fn.body, node => {
    if (node instanceof FunctionDeclaration) nested = true;
    if (node instanceof VariableStatement) for (const decl of node.declarations) locals.add(decl.name.text);
    if (node instanceof IdentifierExpression) uses.set(node.text, (uses.get(node.text) ?? 0) + 1);
  });
  if (nested || locals.has("i8x16") || locals.has("v128") || locals.has("i16x8")) return;
  const name = (expr: Expression | null) => expr instanceof IdentifierExpression ? expr.text : undefined;
  const binaryLaneCall = (expr: Expression | null, op: string) => expr instanceof CallExpression &&
    expr.args.length === 2 && lane(expr) === op ? expr : undefined;
  const constant = (stmt: Node) => {
    const decl = stmt instanceof VariableStatement && stmt.declarations.length === 1 ? stmt.declarations[0] : undefined;
    return decl && decl.flags & CommonFlags.Const && (!decl.type || simpleType(decl.type, "v128")) ? decl : undefined;
  };
  const nibbleIndex = (expr: Expression): { input: string; high: boolean } | undefined => {
    if (!(expr instanceof CallExpression) || vector(expr) !== "and" || expr.args.length !== 2) return;
    const mask = expr.args.findIndex(arg => arg instanceof CallExpression && arg.args.length === 1 &&
      lane(arg) === "splat<i8>" && signedDotLiteral(arg.args[0]) === 15);
    if (mask < 0) return;
    const value = expr.args[1 - mask];
    const shifted = value instanceof CallExpression && value.args.length === 2 &&
      ["shr<u8>", "shr<u16>", "shr<i8>", "shr<i16>"].includes(shift(value) ?? "") &&
      signedDotLiteral(value.args[1]) === 4;
    const input = name(shifted ? value.args[0] : value);
    return input && locals.has(input) ? { input, high: shifted } : undefined;
  };
  walk(fn.body, node => {
    if (!(node instanceof BlockStatement)) return;
    const { statements } = node;
    for (let at = 3; at < statements.length; ++at) {
      const stmt = statements[at];
      const store = stmt instanceof ExpressionStatement ? stmt.expression : undefined;
      if (!(store instanceof CallExpression) || vector(store) !== "store" || store.args.length !== 2 || !name(store.args[0])) continue;
      const add = binaryLaneCall(store.args[1], "add<i8>");
      const first = constant(statements[at - 2]), second = constant(statements[at - 1]);
      if (!add || !first || !second || uses.get(first.name.text) !== 2 || uses.get(second.name.text) !== 2) continue;
      const [left, right] = add.args.map(name);
      if (!(left === first.name.text && right === second.name.text || left === second.name.text && right === first.name.text)) continue;
      const a = binaryLaneCall(first.initializer, "swizzle"), b = binaryLaneCall(second.initializer, "swizzle");
      const table = constant(statements[at - 3]);
      if (!a || !b || !table?.initializer || name(a.args[0]) !== table.name.text || name(b.args[0]) !== table.name.text ||
          planNibbleLookup(table.initializer)?.kind !== "popcount") continue;
      const firstIndex = nibbleIndex(a.args[1]), secondIndex = nibbleIndex(b.args[1]);
      if (!firstIndex || !secondIndex || firstIndex.input !== secondIndex.input || firstIndex.high === secondIndex.high) continue;
      const range = add.range;
      const source = at >= 4 ? constant(statements[at - 4]) : undefined;
      const initializer = source?.initializer;
      let input: Expression = Node.createIdentifierExpression(firstIndex.input, range);
      let remove = uses.get(table.name.text) === 3 ? 3 : 2;
      if (remove === 3 && source?.name.text === firstIndex.input && uses.get(firstIndex.input) === 3 &&
          initializer instanceof CallExpression && initializer.args.length === 2 &&
          ["and", "or", "xor", "andnot"].includes(vector(initializer) ?? "") &&
          initializer.args.every(term => term instanceof CallExpression && vector(term) === "load" &&
            term.args.length === 1 && term.args[0] instanceof IdentifierExpression && locals.has(term.args[0].text))) {
        // The literal table and the two lookups cannot observe the input
        // loads. The destination is a plain read, so it can be captured first.
        input = initializer;
        remove++;
      }
      const popcount = Node.createPropertyAccessExpression(Node.createIdentifierExpression("i8x16", range),
        Node.createIdentifierExpression("popcnt", range), range);
      store.args[1] = Node.createCallExpression(popcount, null, [input], range);
      // Keep the table declaration if it is read elsewhere in the function.
      statements.splice(at - remove, remove);
      at = Math.max(2, at - remove);
    }
  });
}
