import {
  BinaryExpression, CallExpression, Expression, IdentifierExpression, IntegerLiteralExpression,
  ParenthesizedExpression, PropertyAccessExpression, Token,
} from "assemblyscript/dist/assemblyscript.js";
import { genericLaneType } from "./source-tree.js";
import type { WordHelper } from "./word-helpers.js";

export const scalarReadBuiltins: ReadonlySet<string> = new Set([
  "i8", "u8", "i16", "u16", "i32", "u32", "i64", "u64", "f32", "f64", "reinterpret",
]);

export function wordLaneRead(call: CallExpression, injected: readonly string[]) {
  const member = call.expression;
  if (!(member instanceof PropertyAccessExpression) || !(member.expression instanceof IdentifierExpression) ||
      !injected.includes(member.expression.text) || call.args.length !== 2) return;
  const ns = member.expression.text;
  const operation = member.property.text;
  let type: string | undefined;
  if (ns === "v128" && operation === "extract_lane") {
    type = genericLaneType(call);
  } else if (!call.typeArguments?.length) {
    const bits = /^i(8|16|32|64)x\d+$/.exec(ns)?.[1];
    if ((bits === "8" || bits === "16") && /^extract_lane_[su]$/.test(operation))
      type = (operation.endsWith("_s") ? "i" : "u") + bits;
    else if ((bits === "32" || bits === "64") && operation === "extract_lane")
      type = "i" + bits;
    else if ((ns === "f32x4" || ns === "f64x2") && operation === "extract_lane")
      type = ns.slice(0, 3);
  }
  if (!type || !/^(?:[iu](?:8|16|32|64)|f(?:32|64))$/.test(type)) return;
  const [input, index] = call.args;
  if (!(index instanceof IntegerLiteralExpression)) return;
  const width = Number(type.slice(1)), lane = i64_to_f64(index.value);
  if (!Number.isInteger(lane) || lane < 0 || lane >= 128 / width) return;
  return { input, type, width, lane };
}

export function wordLaneInsert(call: CallExpression, injected: readonly string[]) {
  const member = call.expression;
  if (!(member instanceof PropertyAccessExpression) || !(member.expression instanceof IdentifierExpression) ||
      !injected.includes(member.expression.text) || member.property.text !== "replace_lane" ||
      call.args.length !== 3) return;
  const ns = member.expression.text;
  const type = ns === "v128" ? genericLaneType(call) :
    !call.typeArguments?.length ? /^([if](?:8|16|32|64))x\d+$/.exec(ns)?.[1] : undefined;
  const [input, index, value] = call.args;
  if (!type || !/^(?:[iu](?:8|16|32|64)|f(?:32|64))$/.test(type) ||
      !(index instanceof IntegerLiteralExpression)) return;
  const lane = i64_to_f64(index.value);
  if (!Number.isInteger(lane) || lane < 0 || lane >= 128 / Number(type.slice(1))) return;
  return { input, type, lane, value };
}

/** A lane memory instruction whose lane and Wasm memarg are compile-time constants. */
export function wordLaneMemory(call: CallExpression) {
  const member = call.expression;
  if (!(member instanceof PropertyAccessExpression) || !(member.expression instanceof IdentifierExpression) ||
      member.expression.text !== "v128" || call.args.length < 3 || call.args.length > 5) return;
  const name = /^(load|store)(8|16|32|64)?_lane$/.exec(member.property.text);
  if (!name) return;
  const type = name[2] ? !call.typeArguments?.length && "u" + name[2] : genericLaneType(call);
  if (!type || !/^(?:[iu](?:8|16|32|64)|f(?:32|64))$/.test(type)) return;
  const [ptr, input, index, offset, align] = call.args;
  if (!(index instanceof IntegerLiteralExpression) || (offset && !(offset instanceof IntegerLiteralExpression)) ||
      (align && !(align instanceof IntegerLiteralExpression))) return;
  const width = Number(type.slice(1));
  const bit = width * i64_to_f64(index.value);
  const immediate = offset ? i64_to_f64(offset.value) : 0;
  const alignment = align ? i64_to_f64(align.value) : 1;
  if (bit < 0 || bit >= 128 || immediate < 0 || immediate > 0xffffffff ||
      ![1, 2, 4, 8].includes(alignment) || alignment > width / 8) return;
  return { store: name[1] === "store", ptr, input, type: "u" + width, width,
    half: bit < 64 ? "lo" : "hi", shift: bit % 64, immediate, alignment };
}

/** A wrapping sum of every i32 lane, with no effects besides local reads. */
export function horizontalWordSum(helper: WordHelper | undefined, injected: readonly string[]): boolean {
  if (!helper || helper.params.length !== 1 || helper.writes.length ||
      (helper.returnType !== "i32" && helper.returnType !== "u32")) return false;
  const [parameter] = helper.params;
  let lanes = 0;
  function visit(expr: Expression): boolean {
    if (expr instanceof ParenthesizedExpression) return visit(expr.expression);
    if (expr instanceof BinaryExpression)
      return expr.operator === Token.Plus && visit(expr.left) && visit(expr.right);
    if (!(expr instanceof CallExpression)) return false;
    if (expr.expression instanceof IdentifierExpression && !expr.typeArguments?.length &&
        expr.args.length === 1 && /^(i32|u32)$/.test(expr.expression.text) &&
        expr.expression.text !== parameter)
      return visit(expr.args[0]);
    const read = wordLaneRead(expr, injected);
    if (!read || read.width !== 32 || !/^[iu]/.test(read.type) ||
        !(read.input instanceof IdentifierExpression) || read.input.text !== parameter) return false;
    const bit = 1 << read.lane;
    if (lanes & bit) return false;
    lanes |= bit;
    return true;
  }
  return visit(helper.result) && lanes === 15;
}

export function widenedWordSumInput(arg: Expression, method: (call: CallExpression) => string | undefined,
  helper?: WordHelper) {
  if (!(arg instanceof CallExpression)) return;
  if (helper && (helper.params.length !== 1 || helper.writes.length)) return;
  const wide = helper ? helper.result : arg;
  if (!(wide instanceof CallExpression) || method(wide) !== "extadd_pairwise<u16>" || wide.args.length !== 1) return;
  const narrow = wide.args[0];
  const bytes = narrow instanceof CallExpression && method(narrow) === "extadd_pairwise<u8>" && narrow.args.length === 1;
  const input = bytes ? narrow.args[0] : narrow;
  if (helper && (!(input instanceof IdentifierExpression) || input.text !== helper.params[0])) return;
  return { input: helper ? arg.args[0] : input, bytes };
}
