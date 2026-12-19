import {
  BinaryExpression, BlockStatement, CallExpression, CommonFlags, DeclarationStatement,
  DecoratorKind, Expression, ExpressionStatement, FunctionDeclaration, IdentifierExpression,
  ImportStatement, IntegerLiteralExpression, Node, ParameterNode, ParenthesizedExpression,
  PropertyAccessExpression, ReturnStatement, Source, Statement, Token, UnaryPostfixExpression, UnaryPrefixExpression,
  VariableDeclaration, VariableStatement, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { genericLaneType, simpleType, walk } from "./source-tree.js";
import { rotatedByteSet } from "./byte-range.js";
import { simdTarget } from "./target.js";

const boolean = new Map<number, (a: number, b: number) => number>([
  [Token.Ampersand, (a, b) => a & b], [Token.Bar, (a, b) => a | b], [Token.Caret, (a, b) => a ^ b],
]);
const compares = new Map<string, (a: number, b: number) => boolean>([
  ["eq", (a, b) => a === b], ["ne", (a, b) => a !== b],
  ["lt_u", (a, b) => a < b], ["le_u", (a, b) => a <= b],
  ["gt_u", (a, b) => a > b], ["ge_u", (a, b) => a >= b],
  ["lt_s", (a, b) => (a ^ 128) < (b ^ 128)], ["le_s", (a, b) => (a ^ 128) <= (b ^ 128)],
  ["gt_s", (a, b) => (a ^ 128) > (b ^ 128)], ["ge_s", (a, b) => (a ^ 128) >= (b ^ 128)],
]);

function laneName(call: CallExpression, injected: readonly string[]): string | undefined {
  const member = call.expression;
  if (!(member instanceof PropertyAccessExpression) || !(member.expression instanceof IdentifierExpression) ||
      !injected.includes(member.expression.text)) return;
  if (member.expression.text === "i8x16" && !call.typeArguments?.length) return member.property.text;
  if (member.expression.text !== "v128") return;
  const type = genericLaneType(call);
  if (type !== "i8" && type !== "u8") return;
  const base = member.property.text;
  return /^(lt|le|gt|ge)$/.test(base) ? base + (type === "i8" ? "_s" : "_u") : base;
}

function literal(expr: Expression): number | undefined {
  if (expr instanceof ParenthesizedExpression) return literal(expr.expression);
  if (expr instanceof IntegerLiteralExpression) return i64_to_f64(expr.value);
  if (expr instanceof UnaryPrefixExpression && expr.operator === Token.Minus &&
      expr.operand instanceof IntegerLiteralExpression) return -i64_to_f64(expr.operand.value);
  return undefined;
}

type Mask = { yes: boolean[]; upper: number };
type Operand = number | IdentifierExpression;
type Wrapper = { params: { name: string; vector: boolean }[]; body: Expression };
type Bounds = { lo: number; hi: number; care: number };
const allBytes = Array.from({ length: 256 }, (_, i) => i);

/** Lower pure popcounts of standard byte masks into one test per packed word. */
export function lowerWordByteCounts(
  source: Source, prefix: string, injected: readonly string[], mode: string, statementAt?: (text: string) => Statement,
  speedBuild = false,
): string[] {
  if (!source.text.includes("popcnt") || !injected.some(name => name === "i8x16" || name === "v128")) return [];
  const direct = mode !== "1";
  const rotate = process.env["AS_SIMD_WORD_ROTATED_BYTE_COUNTS"] === "1";
  const engine = process.env["AS_SIMD_ENGINE"];
  const defaultGate = engine === undefined && process.env["AS_SIMD_WORD_BYTE_GATE"] === undefined;
  const tunedGate = speedBuild && simdTarget() === "x64" &&
    (defaultGate || engine === "v8" || engine === "jsc" || engine === "wago");
  const gateMode = process.env["AS_SIMD_WORD_BYTE_GATE"] ??
    (tunedGate ? engine === "jsc" ? "adaptive-block" : "adaptive-word" : undefined);
  const wrappers = new Map<string, Wrapper>();
  const global = new Set<string>();
  for (const stmt of source.statements) {
    if (stmt instanceof ImportStatement) {
      if (stmt.namespaceName) global.add(stmt.namespaceName.text);
      for (const decl of stmt.declarations ?? []) global.add(decl.name.text);
    }
    walk(stmt, node => {
      if (node instanceof DeclarationStatement || node instanceof ParameterNode) global.add(node.name.text);
    });
    if (!(stmt instanceof FunctionDeclaration) || stmt.typeParameters?.length ||
        stmt.decorators?.some(d => d.decoratorKind !== DecoratorKind.Inline) ||
        !simpleType(stmt.signature.returnType, "i32") || !(stmt.body instanceof BlockStatement) ||
        stmt.body.statements.length !== 1) continue;
    const [ret] = stmt.body.statements;
    if (!(ret instanceof ReturnStatement) || !ret.value) continue;
    const params = stmt.signature.parameters;
    if (params.some(p => p.initializer ||
      !["v128", "i8"].some(type => simpleType(p.type, type)))) continue;
    wrappers.set(stmt.name.text, {
      params: params.map(p => ({ name: p.name.text, vector: simpleType(p.type, "v128") })),
      body: ret.value,
    });
  }
  if (global.has("popcnt")) return [];
  const adaptive = statementAt && (gateMode === "adaptive-block" || gateMode === "adaptive-word") &&
    !["memory", "sizeof", "u64", "u32", "usize"].some(name => global.has(name));
  const definitions: string[] = [];
  const helpers = new Map<string, string>();

  for (const fn of source.statements) {
    if (!(fn instanceof FunctionDeclaration) || !(fn.body instanceof BlockStatement) ||
        fn.typeParameters?.length) continue;
    const vectors = new Set<string>();
    const constants = new Set<string>();
    const declarations = new Map<string, number>();
    const references = new Map<string, number>();
    const counters = new Set<string>();
    const parents = new WeakMap<Node, Node>();
    const removed = new Map<BlockStatement, Set<VariableStatement>>();
    const setups = new Map<WhileStatement, Statement>();
    let nested = false;
    walk(fn, (node, parent) => {
      if (parent) parents.set(node, parent);
      if (node instanceof FunctionDeclaration && node !== fn) nested = true;
      if (node instanceof IdentifierExpression)
        references.set(node.text, (references.get(node.text) ?? 0) + 1);
      if (!(node instanceof DeclarationStatement || node instanceof ParameterNode)) return;
      const name = node.name.text;
      declarations.set(name, (declarations.get(name) ?? 0) + 1);
      if ((node instanceof ParameterNode || node instanceof VariableDeclaration) &&
          simpleType(node.type ?? undefined, "u32")) counters.add(name);
      if (node instanceof ParameterNode && simpleType(node.type, "v128")) vectors.add(name);
      if (node instanceof VariableDeclaration) {
        const load = node.initializer;
        if (simpleType(node.type ?? undefined, "v128") ||
            (!node.type && load instanceof CallExpression &&
              load.expression instanceof PropertyAccessExpression &&
              load.expression.expression instanceof IdentifierExpression &&
              injected.includes("v128") && load.expression.expression.text === "v128" &&
              load.expression.property.text === "load" && !load.typeArguments?.length)) vectors.add(name);
        if (node.flags & CommonFlags.Const) constants.add(name);
      }
    });
    if (nested) continue;
    walk(fn.body, node => {
      if (!(node instanceof CallExpression) || !(node.expression instanceof IdentifierExpression) ||
          node.expression.text !== "popcnt" || node.args.length !== 1 ||
          (node.typeArguments?.length && genericLaneType(node) !== "i32")) return;

      let input: IdentifierExpression | undefined;
      let budget = 100;
      const vectorUses = new Set<IdentifierExpression>();
      const aliases = new Map<string, VariableStatement>();
      const assignment = parents.get(node);
      const statement = assignment instanceof BinaryExpression && assignment.right === node &&
        (assignment.operator === Token.Plus_Equals || assignment.operator === Token.Equals) &&
        assignment.left instanceof IdentifierExpression ? parents.get(assignment) : assignment;
      const scope = statement instanceof ExpressionStatement || statement instanceof ReturnStatement ?
        parents.get(statement) : undefined;
      const preceding = new Map<string, VariableStatement>();
      const precedingStatements = new Set<VariableStatement>();
      if (scope instanceof BlockStatement && statement) {
        for (let i = scope.statements.indexOf(statement as ExpressionStatement | ReturnStatement) - 1; i >= 0; i--) {
          const before = scope.statements[i];
          if (!(before instanceof VariableStatement) || before.declarations.length !== 1) break;
          const [decl] = before.declarations;
          if (!(decl.flags & CommonFlags.Const) || !decl.initializer || vectors.has(decl.name.text) ||
              (decl.type && !simpleType(decl.type, "i32")) ||
              references.get(decl.name.text) !== 2 || declarations.get(decl.name.text) !== 1) break;
          preceding.set(decl.name.text, before);
          precedingStatements.add(before);
        }
      }
      // A block-local load may reuse a name in a different loop. Keep the
      // shortcut limited to a directly preceding const in this block.
      let scopedName: string | undefined;
      let scopedReferences = 0;
      if (direct && scope instanceof BlockStatement && statement) {
        const before = scope.statements[
          scope.statements.indexOf(statement as ExpressionStatement | ReturnStatement) - preceding.size - 1
        ];
        const declaration = before instanceof VariableStatement && before.declarations.length === 1
          ? before.declarations[0] : undefined;
        if (declaration && declaration.flags & CommonFlags.Const &&
            (declarations.get(declaration.name.text) ?? 0) > 1 && vectors.has(declaration.name.text)) {
          const name = declaration.name.text;
          let localDeclarations = 0;
          walk(scope, child => {
            if (child instanceof DeclarationStatement && child.name.text === name) localDeclarations++;
            if (child instanceof IdentifierExpression && child.text === name) scopedReferences++;
          });
          if (localDeclarations === 1) scopedName = name;
        }
      }
      const operand = (expr: Expression, bindings?: ReadonlyMap<string, Operand>): Operand | undefined => {
        if (expr instanceof ParenthesizedExpression) return operand(expr.expression, bindings);
        if (!(expr instanceof IdentifierExpression)) return literal(expr);
        if (bindings) return bindings.get(expr.text);
        if (vectors.has(expr.text) && (declarations.get(expr.text) === 1 || expr.text === scopedName)) {
          vectorUses.add(expr);
          return expr;
        }
        return undefined;
      };
      const broadcast = (expr: Expression, bindings?: ReadonlyMap<string, Operand>): number | undefined => {
        if (!(expr instanceof CallExpression) || laneName(expr, injected) !== "splat" || expr.args.length !== 1) return;
        const value = operand(expr.args[0], bindings);
        const unsigned = genericLaneType(expr) === "u8";
        if (typeof value !== "number" || !Number.isInteger(value) || (unsigned ? value < 0 || value > 255 : value < -128 || value > 127)) return;
        return value & 255;
      };
      const parse = (expr: Expression, bindings?: ReadonlyMap<string, Operand>): Mask | undefined => {
        if (--budget < 0) return;
        if (expr instanceof ParenthesizedExpression) return parse(expr.expression, bindings);
        if (expr instanceof UnaryPrefixExpression && expr.operator === Token.Tilde) {
          const a = parse(expr.operand, bindings);
          if (a) return { yes: a.yes.map(on => !on), upper: a.upper ^ 65535 };
          return;
        }
        if (expr instanceof BinaryExpression) {
          const combine = boolean.get(expr.operator);
          if (!combine) return;
          const a = parse(expr.left, bindings);
          const b = parse(expr.right, bindings);
          if (a && b) return { yes: a.yes.map((on, i) => !!combine(+on, +b.yes[i])), upper: combine(a.upper, b.upper) };
          return;
        }
        if (!(expr instanceof CallExpression)) {
          if (!bindings && expr instanceof IdentifierExpression) {
            const alias = preceding.get(expr.text);
            if (alias && !aliases.has(expr.text)) {
              aliases.set(expr.text, alias);
              return parse(alias.declarations[0].initializer!);
            }
          }
          const value = literal(expr);
          if (value === undefined || value < -2147483648 || value > 2147483647 ||
              (value & 65535) !== 0 && (value & 65535) !== 65535) return;
          return { yes: allBytes.map(() => !!(value & 65535)), upper: value >>> 16 };
        }
        if (laneName(expr, injected) === "bitmask" && expr.args.length === 1) {
          const cmp = expr.args[0];
          if (!(cmp instanceof CallExpression) || cmp.args.length !== 2) return;
          const test = compares.get(laneName(cmp, injected) ?? "");
          if (!test) return;
          const left = operand(cmp.args[0], bindings);
          const right = operand(cmp.args[1], bindings);
          const vector = left instanceof IdentifierExpression ? left : right;
          const constant = broadcast(cmp.args[left === vector ? 1 : 0], bindings);
          if (!(vector instanceof IdentifierExpression) || constant === undefined ||
              input && input.text !== vector.text) return;
          input = vector;
          return {
            yes: allBytes.map(x => left === vector ? test(x, constant) : test(constant, x)), upper: 0,
          };
        }
        if (!(expr.expression instanceof IdentifierExpression) || expr.typeArguments?.length ||
            declarations.has(expr.expression.text) || bindings?.has(expr.expression.text)) return;
        const helper = wrappers.get(expr.expression.text);
        if (!helper || expr.args.length !== helper.params.length) return;
        const resolved = new Map<string, Operand>();
        for (const [i, arg] of expr.args.entries()) {
          const value = operand(arg, bindings);
          const param = helper.params[i];
          if (value === undefined || (param.vector ? !(value instanceof IdentifierExpression) :
              typeof value !== "number" || value < -128 || value > 127)) return;
          resolved.set(param.name, value);
        }
        return parse(helper.body, resolved);
      };
      const mask = parse(node.args[0]);
      if (!mask || !input ||
          (aliases.size && (!constants.has(input.text) || aliases.size !== precedingStatements.size))) return;
      const body = countBody(mask, mode, rotate, gateMode);
      if (!body) return;
      let ptr: IdentifierExpression | undefined;
      let loadStmt: VariableStatement | undefined;
      const scoped = input.text === scopedName;
      const uses = scoped ? scopedReferences : references.get(input.text);
      if (direct && !global.has("load") && !global.has("ASC_FEATURE_THREADS") &&
          scope instanceof BlockStatement && constants.has(input.text) &&
          uses === vectorUses.size + 1) {
        const before = scope.statements[scope.statements.indexOf(statement as ExpressionStatement | ReturnStatement) - aliases.size - 1];
        if (before instanceof VariableStatement && before.declarations.length === 1) {
          const [decl] = before.declarations;
          const call = decl.initializer;
          if (decl.name.text === input.text && call instanceof CallExpression &&
              call.args.length === 1 && call.args[0] instanceof IdentifierExpression &&
              call.expression instanceof PropertyAccessExpression &&
              call.expression.expression instanceof IdentifierExpression &&
              injected.includes("v128") && call.expression.expression.text === "v128" &&
              call.expression.property.text === "load" && !call.typeArguments?.length) {
            ptr = call.args[0];
            loadStmt = before;
          }
        }
      }
      if (scoped && !loadStmt) return;
      const read = ptr ? `
        const lo = ASC_FEATURE_THREADS ? ${prefix}.lane.load(p) : load<u64>(p);
        const hi = ASC_FEATURE_THREADS ? ${prefix}.lane.take_hi() : load<u64>(p, 8);
      ` : "const lo = v.lo; const hi = v.hi;";
      const helperBody = read + body;
      let name = helpers.get(helperBody);
      if (!name) {
        name = prefix + helpers.size;
        helpers.set(helperBody, name);
        definitions.push(`@inline function ${name}(${ptr ? "p: usize" : "v: " + prefix + ".Vector"}): i32 { ${helperBody} }`);
      }
      if (adaptive && ptr && scope instanceof BlockStatement && scope.statements.length === aliases.size + 3 &&
          scope.statements.at(-2) === statement && assignment instanceof BinaryExpression &&
          assignment.operator === Token.Plus_Equals && assignment.left instanceof IdentifierExpression &&
          counters.has(assignment.left.text) && declarations.get(assignment.left.text) === 1) {
        const loop = parents.get(scope);
        const condition = loop instanceof WhileStatement && loop.condition;
        const blocks = condition instanceof UnaryPostfixExpression && condition.operator === Token.Minus_Minus &&
          condition.operand instanceof IdentifierExpression ? condition.operand.text : undefined;
        const steps = scope.statements.at(-1);
        const advance = steps instanceof ExpressionStatement && steps.expression;
        const total = assignment.left.text;
        const distinct = blocks !== undefined && new Set([ptr.text, blocks, total]).size === 3;
        if (loop instanceof WhileStatement && parents.get(loop) === fn.body && distinct &&
            counters.has(blocks) && declarations.get(blocks) === 1 && declarations.get(ptr.text) === 1 &&
            fn.signature.parameters.some(param => param.name.text === ptr.text && simpleType(param.type, "usize")) &&
            advance instanceof BinaryExpression && advance.operator === Token.Plus_Equals &&
            advance.left instanceof IdentifierExpression && advance.left.text === ptr.text && literal(advance.right) === 16) {
          const gated = countBody(mask, mode, rotate, gateMode.slice(9));
          const invert = ranges(mask.yes.map(on => !on)).length < ranges(mask.yes).length;
          const gate = gated && gated !== body && packedByteGate(mask.yes, invert);
          // For the engine-neutral default, four varying byte bits reject
          // at least 15/16 of uniformly distributed bytes. Keep the wider
          // classes only when an engine profile or explicit mode requests them.
          if (gate && (!defaultGate || gate.varyingBits <= 4)) {
            const helper = `${prefix}Scan${definitions.length}`;
            definitions.push(...adaptiveGateScan(helper, name, read + gated, gate));
            setups.set(loop, statementAt(`if (!ASC_FEATURE_THREADS && sizeof<usize>() == 4 && ${blocks} >= 128 &&
                u64(${ptr.text}) + (u64(${blocks}) << 4) <= (u64(memory.size()) << 16)) {
              ${total} += ${helper}(${ptr.text}, ${blocks});
              ${ptr.text} += usize(${blocks}) << 4;
              ${blocks} = 0;
            }`));
          }
        }
      }
      node.expression = Node.createIdentifierExpression(name, node.range);
      node.args = [ptr ?? input];
      node.typeArguments = null;
      if (scope instanceof BlockStatement && (aliases.size || loadStmt)) {
        let set = removed.get(scope);
        if (!set) removed.set(scope, set = new Set());
        for (const alias of aliases.values()) set.add(alias);
        if (loadStmt) set.add(loadStmt);
      }
    });
    for (const [block, set] of removed)
      block.statements = block.statements.filter(stmt => !set.has(stmt as VariableStatement));
    if (setups.size) fn.body.statements = fn.body.statements.flatMap(stmt => {
      const setup = stmt instanceof WhileStatement && setups.get(stmt);
      return setup ? [setup, stmt] : [stmt];
    });
  }
  return definitions;
}

function countBody(mask: Mask, mode: string, rotate: boolean, gateMode?: string): string | undefined {
  const direct = ranges(mask.yes);
  const inverse = ranges(mask.yes.map(on => !on));
  const invert = inverse.length < direct.length;
  const terms = invert ? inverse : direct;
  const members = rotate && terms.length >= 2 ? allBytes.filter(byte => mask.yes[byte] !== invert) : undefined;
  const pattern = members && rotatedByteSet(members, 2);
  const rotated = pattern && terms.length > 1 + pattern.extras.length ? pattern : undefined;
  if (!terms.length || terms.length > 6 && !rotated) return;
  const sign = rotated && members!.every(byte => (byte & 128) === (members![0] & 128)) ? members![0] & 128 : undefined;
  const factored = mode === "factored" || mode === "factored-xor" || mode === "factored-wrap";
  const emit = (word: string) => {
    if (rotated) {
      if (sign !== undefined) {
        // Within one sign half, the seven-bit translation is bijective.
        // Check the shared sign once after combining the equality flags.
        const match = (input: string, care: number, value: number) =>
          `~(((${input} ^ ${splat(value)}) & ${splat(care)}) + ${splat(127)})`;
        const tests = [
          match(word + "Rotated", rotated.fixed & 127, 0),
          ...rotated.extras.map(extra => match(word, 127, extra & 127)),
        ];
        return `((${tests.join(" | ")}) & ${sign ? word : "~" + word} & ${splat(128)})`;
      }
      const core = testWord({ lo: 0, hi: 0, care: rotated.fixed }, word + "Rotated");
      return [core, ...rotated.extras.map(extra => testWord({ lo: extra, hi: extra, care: 255 }, word))].join(" | ");
    }
    return factored ? factoredWord(terms, word, mode) : terms.map(term => testWord(term, word)).join(" | ");
  };
  const locals = rotated ? ["lo", "hi"].map(word =>
    `const ${word}Rotated = ${rotateBytes(word, rotated.base, sign !== undefined)};`).join("\n") : "";
  const upper = mask.upper.toString(2).replace(/0/g, "").length;
  const signedCount = invert ? `${upper + 16} - counts` : `counts + ${upper}`;
  // Only bit seven of each byte is set. Shift the high word's hits into
  // the adjacent bit positions so one popcount can count all sixteen.
  const count = mode === "pack" ? `popcnt<u64>((${emit("lo")}) | ((${emit("hi")}) >> 1))` :
    `popcnt<u64>(${emit("lo")}) + popcnt<u64>(${emit("hi")})`;
  const gate = (gateMode === "word" || gateMode === "block") && terms.length >= 3 && packedByteGate(mask.yes, invert);
  if (gate) {
    // The subtraction can set a flag in a following byte after a borrow.
    // Only the existence of a flag matters, and the first borrow needs a zero byte.
    const mayMatch = (word: string) => `((((${word}Gate - ${splat(1)}) & ~${word}Gate) & ${splat(128)}) != 0)`;
    const tests = ["lo", "hi"].map(word => `const ${word}Gate = (${word} ^ ${splat(gate.value)}) & ${splat(gate.care)};`);
    const gated = gateMode === "block" ? `${tests.join("\n")}
      if (!(${mayMatch("lo")} || ${mayMatch("hi")})) return ${invert ? upper + 16 : upper};
      ${locals}
      const counts = i32(${count});` : `${tests.join("\n")}
      ${locals}
      const counts = i32((${mayMatch("lo")} ? popcnt<u64>(${emit("lo")}) : 0) +
        (${mayMatch("hi")} ? popcnt<u64>(${emit("hi")}) : 0));`;
    return `${gated}\nreturn ${signedCount};`;
  }
  return `${locals}
    const counts = i32(${count});
    return ${signedCount};`;
}

function adaptiveGateScan(helper: string, exact: string, gated: string, gate: { care: number; value: number }): string[] {
  const candidate = `${helper}Gated`;
  return [`@inline function ${candidate}(p: usize): i32 { ${gated} }`,
    `function ${helper}(p: usize, blocks: u32): u32 {
      let total: u32 = 0;
      while (blocks >= 128) {
        const chunk = blocks < 1024 ? blocks : 1024;
        const stride = usize((chunk >> 3) - 1) << 4;
        let hits = 0;
        for (let probe: usize = 0; probe < 8; ++probe) {
          const base = p + probe * stride;
          const a = (load<u64>(base) ^ ${splat(gate.value)}) & ${splat(gate.care)};
          const b = (load<u64>(base, 8) ^ ${splat(gate.value)}) & ${splat(gate.care)};
          hits += i32((((a - ${splat(1)}) & ~a) & ${splat(128)}) != 0) +
                  i32((((b - ${splat(1)}) & ~b) & ${splat(128)}) != 0);
        }
        const stop = p + (usize(chunk) << 4);
        if (hits <= 4) {
          while (p != stop) { total += ${candidate}(p); p += 16; }
        } else {
          while (p != stop) { total += ${exact}(p); p += 16; }
        }
        blocks -= chunk;
      }
      while (blocks--) { total += ${exact}(p); p += 16; }
      return total;
    }`];
}

function packedByteGate(set: readonly boolean[], invert: boolean):
  { care: number; value: number; varyingBits: number } | undefined {
  let all = 255, any = 0, count = 0;
  for (const byte of allBytes) {
    if (set[byte] === invert) continue;
    all &= byte;
    any |= byte;
    ++count;
  }
  if (count < 3 || count > 8) return;
  const varying = all ^ any;
  // Five or fewer varying bits keeps the conservative class small.
  let varyingBits = 0;
  for (let rest = varying; rest; rest &= rest - 1) ++varyingBits;
  if (varyingBits > 5) return;
  return { care: varying ^ 255, value: all, varyingBits };
}

function rotateBytes(word: string, base: number, lowOnly: boolean): string {
  const bias = (-base) & 255;
  if (!(bias & 127)) return bias && !lowOnly ? `${word} ^ ${splat(128)}` : word;
  // Adding two 7-bit values cannot carry out of a byte. Restore the
  // original sign and the bias sign after the packed addition.
  const sum = `((${word} & ${splat(127)}) + ${splat(bias & 127)})`;
  if (lowOnly) return sum;
  const sign = bias & 128 ? `(~${word} & ${splat(128)})` : `(${word} & ${splat(128)})`;
  return `${sum} ^ ${sign}`;
}

function splat(byte: number): string {
  return "0x" + (byte & 255).toString(16).padStart(2, "0").repeat(8);
}

function factoredWord(terms: readonly Bounds[], word: string, mode: string): string {
  const signs = splat(128);
  const groups: string[][] = [[], [], []];
  for (const { lo, hi, care } of terms) {
    const group = !(care & 128) ? 0 : lo < 128 ? 1 : 2;
    const lower = lo & 127, upper = hi & 127, mask = care & 127;
    const width = upper - lower + 1;
    const low = `(${word} & ${splat(mask)})`;
    let test: string;
    if ((width & (width - 1)) === 0 && !(lower & (width - 1))) {
      const fixed = mask & ~(width - 1);
      const rest = `((${word} & ${splat(fixed)}) ^ ${splat(lower & fixed)})`;
      // Each lane is at most 127, so adding 127 cannot carry out.
      test = fixed === 0 ? signs : `~(${rest} + ${splat(127)})`;
    } else if (lower > 0 && upper < mask && mode === "factored-xor") {
      // For both sums a byte is at most 254. Bit seven in the first
      // sum means x >= lower, and in the second it means x > upper.
      // The latter implies the former, so XOR selects the interval.
      test = `((${low} + ${splat(128 - lower)}) ^ (${low} + ${splat(127 - upper)}))`;
    } else if (lower > 0 && upper < mask && mode === "factored-wrap") {
      // A seven-bit modular subtraction maps exactly this interval to
      // zero through width - 1. The addition stays within each byte.
      const normalized = `((${low} + ${splat(128 - lower)}) & ${splat(127)})`;
      test = `(${splat(128 | (width - 1))} - ${normalized})`;
    } else {
      // All inputs to the subtractions are in [0, 127]. Adding the
      // high bit to each minuend prevents a borrow into the next lane.
      const atLeast = `((${low} | ${signs}) - ${splat(lower)})`;
      const atMost = `(${splat(upper | 128)} - ${low})`;
      test = lower === 0 ? atMost : upper >= mask ? atLeast : `(${atLeast} & ${atMost})`;
    }
    groups[group].push(test);
  }
  // Test the common sign once per group and strip every non-flag bit
  // together. OR and NOT above only need to be exact in bit seven.
  const gates = [undefined, `~${word}`, word];
  return `((${groups.flatMap((tests, i) => {
    if (!tests.length) return [];
    const union = tests.includes(signs) ? signs : tests.join(" | ");
    return [gates[i] ? `((${union}) & ${gates[i]})` : union];
  }).join(" | ")}) & ${signs})`;
}

function ranges(set: boolean[]): Bounds[] {
  const parts: Bounds[] = [];
  for (let i = 0; i < 256; i++) {
    if (!set[i]) continue;
    const lo = i;
    while (i !== 127 && set[i + 1]) i++;
    parts.push({ lo, hi: i, care: 255 });
  }
  for (let i = 0; i < parts.length; i++) {
    const first = parts[i];
    for (let j = i + 1; j < parts.length; j++) {
      const second = parts[j];
      const bit = second.lo - first.lo;
      if (first.care !== second.care || (bit & (bit - 1)) || !(first.care & bit) ||
          (first.lo & bit) || (first.lo ^ first.hi) >= bit ||
          second.hi - first.hi !== bit) continue;
      first.care ^= bit;
      parts.splice(j--, 1);
    }
  }
  return parts;
}

function testWord({ lo, hi, care }: Bounds, name: string): string {
  const signs = splat(128);
  const width = hi - lo + 1;
  if ((width & (width - 1)) === 0 && !(lo & (width - 1))) {
    const fixed = care & ~(width - 1);
    if (fixed === 128) return `((${name} ^ ${splat((lo & 128) ^ 128)}) & ${signs})`;
    const rest = `((${name} & ${splat(fixed)}) ^ ${splat(lo & fixed)})`;
    return `(~(((${rest} & ${splat(127)}) + ${splat(127)}) | ${rest}) & ${signs})`;
  }
  const low = `(${name} & ${splat(care & 127)})`;
  const sign = care & 128 ? (lo >= 128 ? name : `~${name}`) : signs;
  return `(((${low} | ${signs}) - ${splat(lo & 127)}) &
    (${splat((hi & 127) | 128)} - ${low}) & ${sign} & ${signs})`;
}
