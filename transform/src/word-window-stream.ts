import {
  BinaryExpression, BlockStatement, CallExpression, Expression, ExpressionStatement, FunctionDeclaration,
  IdentifierExpression, IntegerLiteralExpression, Statement, Token, UnaryPostfixExpression, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { simpleType } from "./source-tree.js";

export type WordWindow = {
  source: string;
  lane: string;
  laneBytes: number;
  max: boolean;
  start: number;
  taps: number;
};

function name(expr: Expression): string | undefined {
  return expr instanceof IdentifierExpression ? expr.text : undefined;
}

function advance(statement: Statement): string | undefined {
  const expr = statement instanceof ExpressionStatement ? statement.expression : undefined;
  return expr instanceof BinaryExpression && expr.operator === Token.Plus_Equals &&
    expr.right instanceof IntegerLiteralExpression && i64_to_f64(expr.right.value) === 16
    ? name(expr.left) : undefined;
}

/** Carry intermediate extrema between pairs of output words. */
function streamBody(window: WordWindow, helper: string, prefix: string, borrow: string | undefined): string {
  const { lane, laneBytes, max, start, taps } = window;
  const ordering = max ? "bool" : "i32";
  const combine = borrow ? `borrowExtremum<${lane}, ${ordering}, ${borrow}>` :
    lane === "u8" ? `byteExtremum<${ordering}>` : `laneExtremum<${lane}, ${ordering}>`;
  const sizes = [taps];
  while (sizes[0] > 1) sizes.unshift(Math.ceil(sizes[0] / 2));
  const levels = sizes.length - 1;
  const slot = (level: number, word: number) => `w${level}_${word}`;
  const seed: string[] = [];
  const loop: string[] = [];
  const carry: string[] = [];
  for (let level = 0; level <= levels; ++level) {
    const saved = levels - level;
    for (let word = 0; word < saved + 2; ++word) {
      const output = slot(level, word);
      let value = `load<u64>(src, ${8 * word})`;
      if (level) {
        const bits = (sizes[level] - sizes[level - 1]) * laneBytes * 8;
        const left = slot(level - 1, word), right = slot(level - 1, word + 1);
        const shifted = bits === 64 ? right : `((${left} >> ${bits}) | (${right} << ${64 - bits}))`;
        value = `${prefix}.${combine}(${left}, ${shifted})`;
      }
      if (word < saved) {
        seed.push(`let ${output} = ${value};`);
        carry.push(`${output} = ${slot(level, word + 2)};`);
      } else {
        loop.push(`const ${output} = ${value};`);
      }
    }
  }
  // Leave two original vectors for the tail. Four reduction levels need
  // at most four words of read-ahead beyond the last fast store.
  return `
    function ${helper}(dst: usize, src: usize, blocks: u32): u32 {
      if (ASC_FEATURE_THREADS || sizeof<usize>() != 4 || blocks < 8) return 0;
      const span = u64(blocks) << 4;
      const srcStart = u64(src) + ${start};
      const srcEnd = srcStart + span + ${(taps - 1) * laneBytes};
      const limit = u64(memory.size()) << 16;
      if (srcEnd > limit || u64(dst) + span > limit ||
          (u64(dst) > srcStart && u64(dst) < srcEnd)) return 0;
      src = usize(srcStart);
      const blocksDone = blocks - 2;
      const stop = dst + (usize(blocksDone) << 4);
      ${seed.join("\n")}
      while (dst != stop) {
        ${loop.join("\n")}
        ${prefix}.write(dst, ${slot(levels, 0)}, ${slot(levels, 1)});
        ${carry.join("\n")}
        src += 16;
        dst += 16;
      }
      return blocksDone;
    }
  `;
}

export function streamWordWindows(fn: FunctionDeclaration, prefix: string, borrow: string | undefined,
  match: (call: CallExpression) => WordWindow | undefined, definitions: string[],
  statement: (text: string) => Statement,
): { loop: WhileStatement; setup: Statement }[] {
  if (!(fn.body instanceof BlockStatement)) return [];
  const params = new Map(fn.signature.parameters.map(param => [param.name.text, param.type]));
  const result: { loop: WhileStatement; setup: Statement }[] = [];
  for (const loop of fn.body.statements) {
    if (!(loop instanceof WhileStatement) || !(loop.body instanceof BlockStatement) ||
        loop.body.statements.length !== 3) continue;
    const { condition } = loop;
    if (!(condition instanceof UnaryPostfixExpression) || condition.operator !== Token.Minus_Minus) continue;
    const blocks = name(condition.operand);
    if (!blocks || !simpleType(params.get(blocks), "u32")) continue;
    const [store, first, second] = loop.body.statements;
    if (!(store instanceof ExpressionStatement) || !(store.expression instanceof CallExpression) ||
        store.expression.args.length !== 2) continue;
    const dst = name(store.expression.args[0]);
    const window = match(store.expression);
    if (!dst || !window || !simpleType(params.get(dst), "usize") ||
        !simpleType(params.get(window.source), "usize") || window.source === dst ||
        Math.floor(window.taps / 2) * window.laneBytes > 8) continue;
    const src = window.source;
    const a = advance(first), b = advance(second);
    if (!((a === dst && b === src) || (a === src && b === dst))) continue;
    const helper = `${prefix}Window${definitions.length}`;
    definitions.push(streamBody(window, helper, prefix, borrow));
    result.push({ loop, setup: statement(`{
      const ${helper}Done = ${helper}(${dst}, ${src}, ${blocks});
      ${dst} += usize(${helper}Done) << 4;
      ${src} += usize(${helper}Done) << 4;
      ${blocks} -= ${helper}Done;
    }`) });
  }
  return result;
}
