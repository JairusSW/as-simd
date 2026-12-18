import {
  ASTBuilder, BlockStatement, CommonFlags, DeclarationStatement, DecoratorKind, FunctionDeclaration,
  IfStatement, ImportStatement, Node, Parser, ReturnStatement, Source, SourceKind, Tokenizer,
  VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { simpleType } from "./source-tree.js";

const builtins = new Set(["v128", "i8x16", "i8", "u8", "i32", "u32", "bool"]);
const identifier = /^[A-Za-z_$][\w$]*$/;
const key = (node: Node) => ASTBuilder.build(node).replace(/\s+/g, "").replace(/;$/, "");
const safeName = (name: string) => identifier.test(name) && !builtins.has(name);

function declarations(source: Source): DeclarationStatement[] {
  return source.statements.flatMap(node => {
    if (node instanceof VariableStatement) return node.declarations;
    if (node instanceof DeclarationStatement) return [node];
    return node instanceof ImportStatement ? node.declarations ?? [] : [];
  });
}

function shadows(source: Source): boolean {
  return declarations(source).some(node => builtins.has(node.name.text)) ||
    source.statements.some(node => node instanceof ImportStatement &&
      node.namespaceName && builtins.has(node.namespaceName.text));
}

function signature(fn: FunctionDeclaration, args: number, type: string): fn is FunctionDeclaration & { body: BlockStatement } {
  return fn.body instanceof BlockStatement && !(fn.flags & ~CommonFlags.Export) &&
    !fn.typeParameters?.length && simpleType(fn.signature.returnType ?? undefined, "v128") &&
    !fn.decorators?.some(node => node.decoratorKind !== DecoratorKind.Inline || node.args?.length) &&
    fn.signature.parameters.length === args &&
    fn.signature.parameters.every(param => !param.initializer && safeName(param.name.text) && simpleType(param.type, type)) &&
    new Set(fn.signature.parameters.map(param => param.name.text)).size === args;
}

function initializer(statement: Node | undefined, type: string) {
  if (!(statement instanceof VariableStatement) || statement.declarations.length !== 1) return;
  const [binding] = statement.declarations;
  if (binding.flags !== CommonFlags.Const || binding.decorators?.length || !binding.initializer ||
      !safeName(binding.name.text) || binding.type && !simpleType(binding.type, type)) return;
  return { name: binding.name.text, value: key(binding.initializer) };
}

function resolveFunction(source: Source, name: string, sources: Map<string, Source>) {
  for (const node of source.statements) {
    if (node instanceof FunctionDeclaration && node.name.text === name) return { fn: node, source };
    if (!(node instanceof ImportStatement)) continue;
    const binding = node.declarations?.find(decl => decl.name.text === name);
    if (!binding) continue;
    const owner = sources.get(node.internalPath);
    if (!owner || shadows(owner)) return;
    const fn = owner.statements.find(stmt => stmt instanceof FunctionDeclaration &&
      stmt.name.text === binding.foreignName.text && !!(stmt.flags & CommonFlags.Export));
    if (fn instanceof FunctionDeclaration) return { fn, source: owner };
  }
  return undefined;
}

function lanes(expression: string, source: Source, sources: Map<string, Source>): number[] | undefined {
  const match = /^([\w$]+(?:\.splat(?:<u8>)?)?)\(([^()]*)\)$/.exec(expression);
  if (!match) return;
  const [, factory, values] = match;
  const parameters = values.split(",");
  const splat = factory === "i8x16.splat" || factory === "v128.splat<u8>";
  if (parameters.length !== (splat ? 1 : 16)) return;
  if (!splat && factory !== "v128") {
    const wrapper = resolveFunction(source, factory, sources)?.fn;
    if (!wrapper || !signature(wrapper, 16, "u32") || wrapper.body.statements.length !== 1) return;
    const names = wrapper.signature.parameters.map(param => "<i8>" + param.name.text);
    if (key(wrapper.body.statements[0]) !== `returnv128(${names.join(",")})`) return;
  }
  const bytes = parameters.map(param => {
    const match = /^(<i8>)?(-?\d+)(?:-(\d+))?$/.exec(param);
    if (!match || factory !== "v128" && !splat && (match[1] || Number(match[2]) < Number(match[3] ?? 0))) return -1;
    const value = Number(match[2]) - Number(match[3] ?? 0);
    if (!Number.isSafeInteger(value) || value < -128 || value > 255) return -1;
    return value & 255;
  });
  if (splat) return Array(16).fill(bytes[0]);
  return bytes;
}

const cleanLanes = new Map<string, (byte: number) => boolean>([
  ["i8x16.sub_sat_u", byte => byte >= 127],
  ["i8x16.gt_u", byte => byte >= 127],
  ["i8x16.ge_u", byte => byte >= 128],
  ["v128.and", byte => byte === 0 || byte === 128],
]);

/** Prove that every byte below 128 produces zero, with no effects. */
function zeroOnClean(owner: Source, helper: string, sources: Map<string, Source>): boolean {
  const resolved = resolveFunction(owner, helper, sources);
  if (!resolved) return false;
  const { fn, source } = resolved;
  if (!signature(fn, 1, "v128")) return false;
  const body = fn.body.statements;
  const [param] = fn.signature.parameters;
  const output = body.at(-1);
  if (!(output instanceof ReturnStatement) || !output.value || body.length > 2) return false;
  const value = key(output.value);
  const operation = value.slice(0, value.indexOf("("));
  const proveLane = cleanLanes.get(operation);
  const start = `${operation}(${param.name.text},`;
  if (!proveLane || !value.startsWith(start) || !value.endsWith(")")) return false;
  let expression = value.slice(start.length, -1);
  if (body.length === 2) {
    const decl = initializer(body[0], "v128");
    if (!decl || decl.name !== expression || decl.name === param.name.text) return false;
    expression = decl.value;
  }
  // The threshold constructor must not be shadowed by the vector parameter.
  if (expression.startsWith(param.name.text + "(")) return false;
  return lanes(expression, source, sources)?.every(proveLane) ?? false;
}

function match(fn: FunctionDeclaration, owner: Source, sources: Map<string, Source>): string | undefined {
  const count = fn.signature.parameters.length - 3;
  if (count < 2 || count > 8 || !signature(fn, count + 3, "v128")) return;
  const args = fn.signature.parameters.map(param => param.name.text);
  const blocks = args.slice(0, count);
  const [previous, carried, error] = args.slice(count);
  const body = fn.body.statements.filter(stmt => key(stmt) !== "");
  const hasDense = body.length === 4 * count + 2;
  if (!hasDense && body.length !== 4 * count + 1) return;
  const masks = blocks.map((block, i) => {
    const declaration = initializer(body[i], "i32");
    return declaration?.value === `i8x16.bitmask(${block})` ? declaration.name : "";
  });
  const dirty = masks.map((mask, i) => {
    const declaration = initializer(body[i + count], "bool");
    return declaration?.value === `${mask}!=0` ? declaration.name : "";
  });
  const names = [...args, ...masks, ...dirty];
  if (names.includes("") || new Set(names).size !== names.length) return;

  const arm = (node: Node, condition: string): string | undefined => {
    if (!(node instanceof IfStatement) || node.ifFalse || key(node.condition) !== condition) return;
    if (!(node.ifTrue instanceof BlockStatement)) return key(node.ifTrue);
    if (node.ifTrue.statements.length === 1) return key(node.ifTrue.statements[0]);
    return undefined;
  };
  const sparse = 2 * count + Number(hasDense);
  const update = arm(body[sparse + 1], dirty[0]);
  const prefix = error + "=";
  const checker = update?.startsWith(prefix) ? update.slice(prefix.length).split("(")[0] : "";
  if (!safeName(checker) || names.includes(checker)) return;
  const call = (i: number) => `${error}=${checker}(${blocks[i]},${i ? blocks[i - 1] : previous},${error})`;
  const finish = "return" + error;
  if (key(body[body.length - 1]) !== finish) return;
  if (hasDense) {
    const dense = body[2 * count];
    if (!(dense instanceof IfStatement) || dense.ifFalse || !(dense.ifTrue instanceof BlockStatement) ||
        key(dense.condition) !== dirty.join("&")) return;
    const steps = dense.ifTrue.statements;
    if (steps.length !== count + 1 || key(steps[count]) !== finish ||
        steps.slice(0, count).some((node, i) => key(node) !== call(i))) return;
  }
  const merge = (term: string) => `${error}=v128.or(${error},${term})`;
  if (arm(body[sparse], "!" + dirty[0]) !== merge(carried)) return;
  let carry = "";
  for (let i = 0; i < count; i++) {
    if (arm(body[sparse + 1 + 2 * i], dirty[i]) !== call(i)) return;
    if (i === count - 1) break;
    const branch = arm(body[sparse + 2 + 2 * i], `${dirty[i]}&&!${dirty[i + 1]}`);
    if (i === 0) {
      const start = merge("").slice(0, -1);
      carry = branch?.startsWith(start) ? branch.slice(start.length).split("(")[0] : "";
      if (!safeName(carry) || names.includes(carry) || !zeroOnClean(owner, carry, sources)) return;
    }
    if (branch !== merge(`${carry}(${blocks[i]})`)) return;
  }

  // Move each dirty-to-clean carry onto the next chunk's clean arm.
  // Dropping the previous dirty test is valid because the carry is pure
  // and zero on a clean predecessor. Calls to the checker stay ordered.
  return blocks.map((block, i) =>
    `if (i8x16.bitmask(${block})) { ${call(i)}; }
     else { ${merge(i ? `${carry}(${blocks[i - 1]})` : carried)}; }`)
    .join("\n") + "\n" + `return ${error};`;
}

export function mergeChunkCarries(parser: Parser): number {
  const candidates = parser.sources.filter(source => source.text.includes("i8x16.bitmask"));
  if (!candidates.length || parser.sources.some(source => declarations(source).some(node => builtins.has(node.name.text) &&
      node.decorators?.some(decorator => decorator.decoratorKind === DecoratorKind.Global)))) return 0;
  const sources = new Map(parser.sources.map(source => [source.internalPath, source]));
  let merged = 0;
  for (const owner of candidates) {
    if (shadows(owner)) continue;
    for (const fn of owner.statements) {
      if (!(fn instanceof FunctionDeclaration)) continue;
      const body = match(fn, owner, sources);
      if (!body) continue;
      const tokens = new Tokenizer(new Source(SourceKind.User, owner.normalizedPath, `function __chunkCarry(): v128 { ${body} }`));
      const previous = parser.currentSource;
      parser.currentSource = owner;
      try {
        const fragment = parser.parseTopLevelStatement(tokens);
        if (!(fragment instanceof FunctionDeclaration) || !(fragment.body instanceof BlockStatement)) continue;
        fn.body = fragment.body;
        merged++;
      } finally {
        parser.currentSource = previous;
      }
    }
  }
  return merged;
}
