import {
  ArrayLiteralExpression, ASTBuilder, BlockStatement, CallExpression, CommonFlags, DeclarationStatement, DecoratorKind, EnumDeclaration,
  ExpressionStatement, FunctionDeclaration, IdentifierExpression, IfStatement, ImportStatement, IntegerLiteralExpression,
  NamedTypeNode, Node, Parser, PropertyAccessExpression, ReturnStatement, Source, SourceKind, SwitchStatement,
  TernaryExpression, Tokenizer, VariableStatement, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { simpleType } from "./source-tree.js";

type Width = 6 | 8;
type DecodeTable = "pair" | "signed" | "signed-padded";
const helper = "__asSimdCompactDecodeTable";
const intrinsics = new Set(["ASC_FEATURE_SIMD", "memory", "load", "store", "u8", "u16", "u32", "u64",
  "usize", "i32", "f32", "bool", "void"]);
const reserved = (name: string) => intrinsics.has(name) || name.startsWith(helper);

function resolve(source: Source, name: string, sources: Map<string, Source>) {
  for (const stmt of source.statements) {
    if (stmt instanceof FunctionDeclaration || stmt instanceof EnumDeclaration) {
      if (stmt.name.text === name) return { source, declaration: stmt };
    } else if (stmt instanceof ImportStatement) {
      const binding = stmt.declarations?.find(binding => binding.name.text === name);
      if (!binding) continue;
      const origin = sources.get(stmt.internalPath);
      const declaration = origin?.statements.find(node =>
        (node instanceof FunctionDeclaration || node instanceof EnumDeclaration) &&
        !!(node.flags & CommonFlags.Export) && node.name.text === binding.foreignName.text);
      if (origin && (declaration instanceof FunctionDeclaration || declaration instanceof EnumDeclaration))
        return { source: origin, declaration };
      return;
    }
  }
  return;
}

function shadowsIntrinsic(source: Source, globalOnly: boolean): boolean {
  return source.statements.some(stmt => {
    if (!globalOnly && stmt instanceof ImportStatement)
      return !!(stmt.namespaceName && reserved(stmt.namespaceName.text) ||
        stmt.declarations?.some(binding => reserved(binding.name.text)));
    const declarations = stmt instanceof VariableStatement ? stmt.declarations :
      stmt instanceof DeclarationStatement ? [stmt] : [];
    return declarations.some(decl => reserved(decl.name.text) &&
      (!globalOnly || decl.decorators?.some(decorator => decorator.decoratorKind === DecoratorKind.Global)));
  });
}
function functionBody(fn: Node, types: string[], result: string, allowDefaults = false) {
  if (!(fn instanceof FunctionDeclaration) || !(fn.body instanceof BlockStatement) ||
      fn.flags & ~CommonFlags.Export || fn.typeParameters?.length ||
      fn.decorators?.some(d => d.decoratorKind !== DecoratorKind.Inline || d.args?.length) ||
      fn.signature.parameters.length !== types.length || !simpleType(fn.signature.returnType ?? undefined, result) ||
      !fn.signature.parameters.every((param, i) => (allowDefaults || !param.initializer) &&
        simpleType(param.type, types[i]))) return;
  const params = fn.signature.parameters.map(param => param.name.text);
  if (!safeNames(params)) return;
  return { params, statements: fn.body.statements };
}

function safeNames(names: string[]): boolean {
  return new Set(names).size === names.length && names.every(name => /^[A-Za-z_$][\w$]*$/.test(name) && !reserved(name));
}

function constBinding(stmt: Node | undefined, type: string) {
  if (!(stmt instanceof VariableStatement) || stmt.declarations.length !== 1) return;
  const [decl] = stmt.declarations;
  if (decl.flags === CommonFlags.Const && (!decl.type || simpleType(decl.type, type)) &&
      !decl.decorators?.length && decl.initializer) return { name: decl.name.text, initializer: decl.initializer };
  return;
}

function callName(node: Node | null | undefined): string | undefined {
  return node instanceof CallExpression && node.expression instanceof IdentifierExpression &&
    !node.typeArguments?.length ? node.expression.text : undefined;
}

function namedType(node: Node | null | undefined): string | undefined {
  if (!(node instanceof NamedTypeNode)) return;
  const name = node.name.identifier.text;
  return simpleType(node, name) ? name : undefined;
}

function sameShape(nodes: Node[], expected: string[]): boolean {
  return nodes.length === expected.length && nodes.every((node, i) =>
    ASTBuilder.build(node).replace(/\s+/g, "") === expected[i].replace(/\s+/g, ""));
}

function readsUnpackedGroups(declaration: Node): boolean {
  const fn = functionBody(declaration, ["usize", "i32"], "u64");
  if (!fn) return false;
  const [ptr, width] = fn.params;
  return sameShape(fn.statements, [
    `if (${width} == 4) return load<u16>(${ptr});`,
    `if (${width} == 16) return load<u64>(${ptr});`,
    `if (${width} == 8) return load<u32>(${ptr});`,
    `return u32(load<u16>(${ptr})) | (u32(load<u8>(${ptr}, 2)) << 16)`,
  ]);
}

function readsSignedHalfword(declaration: Node): boolean {
  const fn = functionBody(declaration, ["u32", "i32", "usize"], "u32");
  if (!fn) return false;
  const [code, width, table] = fn.params;
  const [first, second, third, result] = fn.statements;
  const signBit = constBinding(first, "i32"), magnitude = constBinding(second, "u32"), sign = constBinding(third, "u32");
  return fn.statements.length === 4 && !!signBit && !!magnitude && !!sign &&
    safeNames([...fn.params, signBit.name, magnitude.name, sign.name]) &&
    sameShape([signBit.initializer, magnitude.initializer, sign.initializer, result], [
      `1 << (${width} - 1)`,
      `${code} & (${signBit.name} - 1)`,
      `(${code} & ${signBit.name}) << (32 - ${width})`,
      `return (u32(load<u16>(${table} + 2 * usize(${magnitude.name}))) << 16) | ${sign.name}`,
    ]);
}

function pairLookup(declaration: Node): string | undefined {
  const fn = functionBody(declaration, ["u32", "i32", "usize"], "u64");
  if (!fn) return;
  const [codes, width, table] = fn.params;
  const [first, second, result] = fn.statements;
  const lo = constBinding(first, "u32"), hi = constBinding(second, "u32");
  const lookup = callName(lo?.initializer);
  if (fn.statements.length === 3 && lo && hi && lookup && safeNames([...fn.params, lo.name, hi.name, lookup]) &&
      sameShape([lo.initializer, hi.initializer, result], [
        `${lookup}(${codes}, ${width}, ${table})`,
        `${lookup}(${codes} >> ${width}, ${width}, ${table})`,
        `return u64(${lo.name}) | (u64(${hi.name}) << 32)`,
      ])) return lookup;
  return;
}

/** The guarded loop executes only the unscaled, sub-16-bit arm. */
function matchGroupLoop(declaration: FunctionDeclaration) {
  const params = declaration.signature.parameters;
  const formatType = namedType(params[3]?.type);
  if (!formatType || !safeNames([formatType])) return;
  const scaledLoop = params.length === 6;
  const expected = ["usize", "usize", "usize", formatType];
  if (scaledLoop) expected.push("bool", "f32");
  const fn = functionBody(declaration, expected, "void", true);
  if (!fn) return;
  const [dst, src, count, format, scaled] = fn.params;
  const [widthDecl, byteDecl, feature] = fn.statements;
  const packedWidth = constBinding(widthDecl, "i32"), groupBytes = constBinding(byteDecl, "usize");
  if (!packedWidth || !groupBytes) return;
  const width = packedWidth.name, bytes = groupBytes.name;
  const getWidth = callName(packedWidth.initializer);
  if (!getWidth || !sameShape([packedWidth.initializer, groupBytes.initializer], [
    `${getWidth}(${format})`, `usize(${width} >> 1)`,
  ])) return;
  const fallback = feature instanceof IfStatement && feature.ifFalse instanceof BlockStatement &&
    sameShape([feature.condition], ["ASC_FEATURE_SIMD"]) ? feature.ifFalse : undefined;
  const scalar = fallback?.statements ?? fn.statements;
  const start = fallback ? 0 : 2;
  const tail = fallback ? fn.statements.slice(3) : scalar.slice(4);
  if ((fallback && scalar.length !== 2) ||
      tail.some(stmt => stmt instanceof VariableStatement || stmt instanceof DeclarationStatement)) return;
  const [tableDecl, loop] = scalar.slice(start, start + 2);
  const binding = constBinding(tableDecl, "usize");
  const choice = binding?.initializer;
  if (!binding || !(choice instanceof TernaryExpression) || !(loop instanceof WhileStatement) ||
      !(loop.body instanceof BlockStatement)) return;
  const table = binding.name;
  const getTable = callName(choice.ifThen);
  if (!getTable) return;
  const statements = loop.body.statements;
  const load = constBinding(statements[0], "u64");
  const readGroup = callName(load?.initializer);
  if (!load || !readGroup) return;
  const word = load.name;
  let stores = statements.slice(1, 3);
  if (scaledLoop) {
    const scale = statements[1], compact = scale instanceof IfStatement && scale.ifFalse;
    if (!(scale instanceof IfStatement) || !(compact instanceof IfStatement) || !(compact.ifTrue instanceof BlockStatement) ||
        !sameShape([scale.condition, compact.condition], [scaled, `${width} < 16`])) return;
    stores = compact.ifTrue.statements;
  }
  const first = stores[0];
  const store = first instanceof ExpressionStatement && first.expression;
  const packPair = store instanceof CallExpression ? callName(store.args[1]) : undefined;
  if (!packPair ||
      !safeNames([...fn.params, width, bytes, table, word, getWidth, getTable, packPair, readGroup]) ||
      !sameShape([choice, loop.condition, load.initializer], [
        `${width} < 16 ? ${getTable}(${format}) : 0`, `${count} >= 4`,
        `${readGroup}(${src}, ${width})`,
      ]) || !sameShape(stores, [
        `store<u64>(${dst}, ${packPair}(u32(${word}), ${width}, ${table}))`,
        `store<u64>(${dst}, ${packPair}(u32(${word}) >> (2 * ${width}), ${width}, ${table}), 8)`,
      ]) || !sameShape(statements.slice(scaledLoop ? 2 : 3), [
        `${src} += ${bytes}`, `${dst} += 16`, `${count} -= 4`,
      ])) return;
  return { scalar, insert: start + 1, dst, src, count, format, formatType, scaled: scaledLoop ? scaled : undefined,
    width, bytes, table, word, getWidth, getTable, readGroup, packPair };
}

/** Pair two exact magnitude lookups. Restore the two sign bits in the packed word. */
function compactTable(entries: number[]): string {
  return Array.from({ length: entries.length ** 2 }, (_, index) => {
    const lo = entries[index % entries.length];
    const hi = entries[Math.floor(index / entries.length)];
    return (lo | (hi << 16)) >>> 0;
  }).join(", ");
}

function signedTable(entries: number[], padded: boolean): string {
  const positive = entries.map(entry => (entry << 16) >>> 0);
  const signed = positive.concat(positive.map(bits => (bits | 0x80000000) >>> 0));
  // With zero padding, overlapping 64-bit reads place the result in
  // either half of the word without a shift. The last low half needs a guard.
  return padded ? signed.map(bits => `0, ${bits}`).concat("0").join(", ") : signed.join(", ");
}

function literalTables(provider: Node, tableType: string, formatType: string, format: EnumDeclaration,
  widths: ReadonlySet<Width>, layout: DecodeTable, widthParameter: string): string[] {
  const fn = functionBody(provider, [tableType], "usize");
  if (!fn) return [];
  const cases = fn.statements[0];
  const members = new Set(format.values.map(member => member.name.text));
  if (!(cases instanceof SwitchStatement) || !(cases.condition instanceof IdentifierExpression) ||
      cases.condition.text !== fn.params[0]) return [];
  const declarations: string[] = [];
  for (const { label, statements } of cases.cases) {
    if (!(label instanceof PropertyAccessExpression) || !(label.expression instanceof IdentifierExpression) ||
        label.expression.text !== tableType || !members.has(label.property.text) || statements.length !== 1) continue;
    const result = statements[0];
    const value = result instanceof ReturnStatement && result.value;
    if (!(value instanceof CallExpression) || !(value.expression instanceof PropertyAccessExpression)) continue;
    const callee = value.expression;
    const array = value.args[0];
    if (!(callee.expression instanceof IdentifierExpression) || callee.expression.text !== "memory" ||
        callee.property.text !== "data" || value.typeArguments?.length !== 1 ||
        !simpleType(value.typeArguments[0], "u16") || value.args.length !== 1 ||
        !(array instanceof ArrayLiteralExpression)) continue;
    const size = array.elementExpressions.length;
    const width = size === 32 ? 6 : size === 128 ? 8 : undefined;
    if (!width || !widths.has(width)) continue;
    const entries = array.elementExpressions.map(entry =>
      entry instanceof IntegerLiteralExpression ? Number(i64_to_string(entry.value, true)) : -1);
    if (entries.some(entry => entry < 0 || entry > 0xffff)) continue;
    const words = layout === "pair" ? compactTable(entries) : signedTable(entries, layout === "signed-padded");
    declarations.push(`case ${formatType}.${label.property.text}:
      return ${widthParameter} == ${width} ? memory.data<u32>([${words}]) : 0;`);
  }
  return declarations;
}

function decodePairBody(layout: DecodeTable): string {
  if (layout !== "pair") {
    const padded = layout === "signed-padded";
    const indexShift = padded ? 3 : 2;
    return `
      const mask = u32((1 << width) - 1) << ${indexShift};
      const lo = table + usize((codes << ${indexShift}) & mask);
      const hi = table + usize((codes >> (width - ${indexShift})) & mask);
      ${padded ? "return load<u64>(lo, 4) | load<u64>(hi);"
        : "return u64(load<u32>(lo)) | (u64(load<u32>(hi)) << 32);"}`;
  }
  return `
    const sign = u32(1 << (width - 1));
    const mask = sign - 1;
    const index = (codes & mask) | ((codes >> 1) & (mask << (width - 1)));
    const signs = ((codes & sign) << (16 - width)) | ((codes & (sign << width)) << (32 - 2 * width));
    const words = load<u32>(table + usize(index) * 4) | signs;
    return (u64(words & 0xffff) << 16) | (u64(words & 0xffff0000) << 32);`;
}

function tableValidator(layout: DecodeTable): string {
  if (layout === "pair") return `
    let cursor = expanded;
    for (let hi: usize = 0; hi < size; ++hi) {
      const upper = u32(load<u16>(original + 2 * hi)) << 16;
      for (let lo: usize = 0; lo < size; ++lo) {
        const pair = upper | u32(load<u16>(original + 2 * lo));
        if (load<u32>(cursor) != pair) return false;
        cursor += 4;
      }
    }
    return true;`;
  const padded = layout === "signed-padded";
  const byteWidth = padded ? 8 : 4;
  const loadPositive = padded ? "load<u64>(expanded + i * 8)" : "load<u32>(expanded + i * 4)";
  const loadNegative = padded ? "load<u64>(negative + i * 8)" : "load<u32>(negative + i * 4)";
  const word = padded ? "u64(load<u16>(original + i * 2)) << 48" : "u32(load<u16>(original + i * 2)) << 16";
  return `
    const negative = expanded + size * ${byteWidth};
    let diff: ${padded ? "u64" : "u32"} = 0;
    for (let i: usize = 0; i < size; ++i) {
      const expected = ${word};
      diff |= (${loadPositive} ^ expected) |
        (${loadNegative} ^ (expected | ${padded ? "0x8000000000000000" : "0x80000000"}));
    }
    return diff == 0${padded ? " && load<u32>(negative + size * 8) == 0" : ""};`;
}

type GroupPlan = NonNullable<ReturnType<typeof matchGroupLoop>>;
function guardedLoop(plan: GroupPlan, layout: DecodeTable, helper: string): string {
  const { dst, src, count, format, scaled, width, bytes, table, word, readGroup } = plan;
  const expanded = helper + "Expanded", size = helper + "Size", end = helper + "End", limit = helper + "Limit";
  const expandedBytes = layout === "pair" ? `4 * ${size} * ${size}` :
    layout === "signed-padded" ? `16 * ${size} + 4` : `8 * ${size}`;
  // Pay the validation cost only on work that can amortize it. The regular
  // loop still owns all scaled inputs, short loops, and unsafe destinations.
  const minimum = layout === "pair" ? `usize(4) << (2 * ${width} - 2)` : `usize(8) << ${width}`;
  return `
    if (${scaled ? `!${scaled} && ` : ""}(${width} == 6 || ${width} == 8) && ${count} >= (${minimum})) {
      const ${expanded} = ${helper}(${format}, ${width});
      if (${expanded} != 0) {
        const ${size} = usize(1) << (${width} - 1);
        const ${end} = u64(${dst}) + ((u64(${count}) & ~u64(3)) << 2);
        const ${limit} = u64(memory.size()) << 16;
        if (${end} <= ${limit} && u64(${table}) + 2 * ${size} <= ${limit} &&
            (${end} <= u64(${table}) || u64(${table}) + 2 * ${size} <= u64(${dst})) &&
            (${end} <= u64(${expanded}) || u64(${expanded}) + (${expandedBytes}) <= u64(${dst})) &&
            ${helper}Valid(${table}, ${expanded}, ${size})) {
          do {
            const ${word} = u32(${readGroup}(${src}, ${width}));
            store<u64>(${dst}, ${helper}Pair(${word}, ${width}, ${expanded}));
            store<u64>(${dst}, ${helper}Pair(${word} >> (2 * ${width}), ${width}, ${expanded}), 8);
            ${src} += ${bytes};
            ${dst} += 16;
            ${count} -= 4;
          } while (${count} >= 4);
        }
      }
    }`;
}

function proveGroup(owner: Source, sources: Map<string, Source>, plan: GroupPlan) {
  const format = resolve(owner, plan.formatType, sources);
  const width = resolve(owner, plan.getWidth, sources);
  const provider = resolve(owner, plan.getTable, sources);
  const load = resolve(owner, plan.readGroup, sources);
  const pair = resolve(owner, plan.packPair, sources);
  if (!format || !(format.declaration instanceof EnumDeclaration) || format.declaration.decorators?.length ||
      format.declaration.values.some(member => member.initializer && !(member.initializer instanceof IntegerLiteralExpression)) ||
      !width || !(width.declaration instanceof FunctionDeclaration) ||
      !provider || !(provider.declaration instanceof FunctionDeclaration) || !load || !pair) return;
  const widthType = namedType(width.declaration.signature.parameters[0]?.type);
  const tableType = namedType(provider.declaration.signature.parameters[0]?.type);
  const lookupName = pairLookup(pair.declaration);
  const lookup = lookupName && resolve(pair.source, lookupName, sources);
  if (!widthType || !tableType || !lookup ||
      [format, width, provider, load, pair, lookup].some(binding => shadowsIntrinsic(binding.source, false)) ||
      resolve(width.source, widthType, sources)?.declaration !== format.declaration ||
      resolve(provider.source, tableType, sources)?.declaration !== format.declaration ||
      !functionBody(width.declaration, [widthType], "i32") ||
      !readsSignedHalfword(lookup.declaration) || !readsUnpackedGroups(load.declaration)) return;
  return { provider: provider.declaration, format: format.declaration, tableType };
}

function specializeOwner(parser: Parser, owner: Source, sources: Map<string, Source>, widths: ReadonlySet<Width>,
  layout: DecodeTable): boolean {
  if (shadowsIntrinsic(owner, false)) return false;
  const groups = new Map<FunctionDeclaration, Map<string, { helper: string; definitions: string[] }>>();
  const pending: { plan: GroupPlan; dispatch: string }[] = [];
  let next = 0;
  for (const node of owner.statements) {
    if (!(node instanceof FunctionDeclaration)) continue;
    const plan = matchGroupLoop(node);
    const proof = plan && proveGroup(owner, sources, plan);
    if (!plan || !proof) continue;
    let aliases = groups.get(proof.provider);
    let group = aliases?.get(plan.formatType);
    if (!group) {
      const name = next === 0 ? helper : helper + next;
      const formatParameter = name + "Format", widthParameter = name + "Width";
      const cases = literalTables(proof.provider, proof.tableType, plan.formatType, proof.format, widths, layout, widthParameter);
      if (!cases.length) continue;
      next++;
      group = {
        helper: name,
        definitions: [
          `function ${name}(${formatParameter}: ${plan.formatType}, ${widthParameter}: i32): usize {
            switch (${formatParameter}) { ${cases.join("\n")} }
            return 0;
          }`,
          `function ${name}Valid(original: usize, expanded: usize, size: usize): bool {
            ${tableValidator(layout)}
          }`,
          `@inline function ${name}Pair(codes: u32, width: i32, table: usize): u64 {
            ${decodePairBody(layout)}
          }`,
        ],
      };
      if (!aliases) groups.set(proof.provider, aliases = new Map());
      aliases.set(plan.formatType, group);
    }
    pending.push({ plan, dispatch: `function ${group.helper}Dispatch(): void {${guardedLoop(plan, layout, group.helper)}}` });
  }
  if (!pending.length) return false;
  const generated: FunctionDeclaration[] = [];
  const definitions = [...groups.values()].flatMap(aliases => [...aliases.values()].flatMap(group => group.definitions));
  const previous = parser.currentSource;
  parser.currentSource = owner;
  try {
    for (const text of [...pending.map(entry => entry.dispatch), ...definitions]) {
      const node = parser.parseTopLevelStatement(new Tokenizer(new Source(SourceKind.User, owner.normalizedPath, text)));
      if (!(node instanceof FunctionDeclaration)) return false;
      generated.push(node);
    }
  } finally {
    parser.currentSource = previous;
  }
  const bodies = generated.splice(0, pending.length).map(node => node.body);
  if (!bodies.every(body => body instanceof BlockStatement)) return false;
  for (const [i, body] of bodies.entries()) {
    const { plan } = pending[i];
    plan.scalar.splice(plan.insert, 0, ...body.statements);
  }
  owner.statements.push(...generated);
  return true;
}

export function specializeFloatDecodePairs(parser: Parser, widths: ReadonlySet<Width>, layout: DecodeTable = "pair"): boolean {
  if (parser.sources.some(source => shadowsIntrinsic(source, true))) return false;
  const sources = new Map(parser.sources.map(source => [source.internalPath, source]));
  let changed = false;
  for (const source of parser.sources)
    if (specializeOwner(parser, source, sources, widths, layout)) changed = true;
  return changed;
}
