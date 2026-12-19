// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.
//
// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Jairus Tanaka

import {
  BlockStatement, CommonFlags, DeclarationStatement, DecoratorKind, FunctionDeclaration,
  ImportStatement, Parser, Source, Statement, VariableDeclaration, VariableStatement, WhileStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { buildProofText, simpleType, walk } from "./source-tree.js";

const identifier = /[A-Za-z_$][\w$]*/g;
const builtins = new Set([
  "usize", "u16", "i16", "i8", "i32", "u32", "i64", "u64", "bool", "v128", "i8x16", "i16x8",
  "load", "ctz", "popcnt", "min", "memory",
]);
const reserved = (name: string) => /^(?:__structural|__jsonWord)/.test(name) || builtins.has(name);

const event = (address: string, packed: boolean) => `
  const code = load<u16>(${address});
  if (code == 34) {
    if (!inString) {
      inString = true;
    } else {
      let slash = ${address} - 2;
      let escaped = false;
      while (slash > srcStart && load<u16>(slash) == 92) {
        escaped = !escaped;
        slash -= 2;
      }
      if (!escaped) inString = false;
    }
    ${packed ? "continue;" : ""}
  }${packed ? "\n  if (inString) continue;\n" : " else if (!inString) {"}
    const folded = code & 0xffdf;
    if (folded == 91) {
      depth++;
    } else if (folded == 93 && --depth == 0) {
      return ${address} + 2;
    }
  ${packed ? "" : "}"}
`;
const eventLoop = `
  while (mask != 0) {
    const lane = usize(ctz(mask) << 1);
    mask &= mask - 1;
    const eventPtr = ptr + lane;
    ${event("eventPtr", true)}
  }
`;
const vectors = [0, 1, 2, 3];
const vectorLoad = (offset: number) => offset ? `load<v128>(ptr + ${offset})` : "load<v128>(ptr)";
const gather = (lane: (i: number) => string) => vectors.map(i =>
  i ? `((<u64>${lane(i)}) << ${16 * i})` : `(<u64>${lane(i)})`).join(" | ");
const composite = `
function composite(srcStart: usize, srcEnd: usize): usize {
  let depth: i32 = 1;
  let ptr = srcStart + 2;
  const srcEnd16 = srcEnd >= 16 ? srcEnd - 16 : 0;
  let inString = false;
  const srcEnd128 = srcEnd >= 128 ? srcEnd - 128 : 0;
  while (ptr <= srcEnd128) {
    ${vectors.map(i => `const packed${i} = i8x16.narrow_i16x8_u(${vectorLoad(i * 32)}, ${vectorLoad(i * 32 + 16)});`).join("\n")}
    let mask: u64 = ${gather(i => `packedEvents(packed${i})`)};
    const quotes: u64 = ${gather(i => `i8x16.bitmask(i8x16.eq(packed${i}, i8x16.splat(34)))`)};
    if (quotes == 0) {
      if (inString) mask = 0;
    } else {
      const slashes = i8x16.bitmask(
        v128.or(
          v128.or(i8x16.eq(packed0, i8x16.splat(92)), i8x16.eq(packed1, i8x16.splat(92))),
          v128.or(i8x16.eq(packed2, i8x16.splat(92)), i8x16.eq(packed3, i8x16.splat(92))),
        ),
      );
      if (slashes || (inString && load<u16>(ptr - 2) == 92)) {
        ${eventLoop}
        ptr += 128;
        continue;
      }
      let inside = quotes;
      ${[1, 2, 4, 8, 16, 32].map(bits => `inside ^= inside << ${bits};`).join("\n")}
      if (inString) inside = ~inside;
      inString = <i64>inside < 0;
      mask &= ~inside & ~quotes;
    }
    while (mask != 0) {
      const lane = usize(ctz(mask) << 1);
      mask &= mask - 1;
      const eventPtr = ptr + lane;
      const folded = load<u16>(eventPtr) & 0xffdf;
      if (folded == 91) depth++;
      else if (folded == 93 && --depth == 0) return eventPtr + 2;
    }
    ptr += 128;
  }
  while (ptr <= srcEnd16) {
    let mask = fullEvents(load<v128>(ptr));
    ${eventLoop}
    ptr += 16;
  }
  while (ptr < srcEnd) {
    ${event("ptr", false)}
    ptr += 2;
  }
  return 0;
}
`;

const classifiers = `
function packedEvents(block: v128): i32 {
  const brackets = i8x16.eq(v128.and(i8x16.sub(block, i8x16.splat(91)), i8x16.splat(<i8>0xdd)), i8x16.splat(0));
  return i8x16.bitmask(v128.or(brackets, i8x16.eq(block, i8x16.splat(34))));
}
function fullEvents(block: v128): i32 {
  const folded = v128.and(block, i16x8.splat(0xffdf));
  const brackets = v128.or(i16x8.eq(folded, i16x8.splat(91)), i16x8.eq(folded, i16x8.splat(93)));
  return i16x8.bitmask(v128.or(brackets, i16x8.eq(block, i16x8.splat(34))));
}
function quoteEvents(block: v128): i32 {
  return i16x8.bitmask(v128.or(i16x8.eq(block, i16x8.splat(34)), i16x8.eq(block, i16x8.splat(92))));
}
function tokenEvents(block: v128): i32 {
  const stop = v128.or(v128.or(i16x8.eq(block, i16x8.splat(44)), i16x8.eq(block, i16x8.splat(125))),
    i16x8.eq(block, i16x8.splat(93)));
  const whitespace = v128.or(i16x8.le_u(i16x8.sub(block, i16x8.splat(9)), i16x8.splat(4)),
    i16x8.eq(block, i16x8.splat(32)));
  return i16x8.bitmask(v128.or(stop, whitespace));
}
`;

const canonicalText = (text: string) => text.replace(/\s+/g, " ").trim()
  .replace(/i16x8\.splat\(<i16>(\d+)\)/g, "i16x8.splat($1)");

function bodyKey(fn: FunctionDeclaration, statements: Statement[], external: ReadonlyMap<string, string>): string | undefined {
  const names = new Map<string, string>();
  let valid = true;
  const bind = (name: string) => {
    if (!/^[A-Za-z_$][\w$]*$/.test(name) || reserved(name)) valid = false;
    if (!names.has(name)) names.set(name, `#${names.size}`);
  };
  for (const param of fn.signature.parameters) bind(param.name.text);
  for (const statement of statements) walk(statement, node => {
    if (node instanceof VariableDeclaration) bind(node.name.text);
  });
  if (!valid) return;
  // Consistent renaming preserves the scope hierarchy, including names the
  // scanner redeclares in distinct inner loops.
  const printed = statements.map(buildProofText);
  if (printed.includes(undefined)) return;
  return printed.map(text => canonicalText(text!
    .replace(identifier, name => names.get(name) ?? external.get(name) ?? name))
    // Only the verified wide loop uses these offsets. Its bound proves
    // that adding any of them cannot wrap a wasm32 pointer.
    .replace(/load<v128>\((#\d+), (\d+)\)/g, (_, ptr, offset) =>
      offset === "0" ? `load<v128>(${ptr})` : `load<v128>(${ptr} + ${offset})`)).join("\n");
}

let keys: Map<string, string> | undefined;
function patternKeys(): Map<string, string> {
  if (keys) return keys;
  const parser = new Parser();
  parser.parseFile(classifiers + composite, "structural-scan-pattern.ts", true);
  const external = new Map([["packedEvents", "#packedEvents"], ["fullEvents", "#fullEvents"]]);
  return keys = new Map((parser.sources[0].statements as FunctionDeclaration[]).map(fn =>
    [bodyKey(fn, (fn.body as BlockStatement).statements, external)!, fn.name.text]));
}

function declarations(owner: Source): DeclarationStatement[] {
  return owner.statements.flatMap(statement => {
    if (statement instanceof VariableStatement) return statement.declarations;
    if (statement instanceof DeclarationStatement) return [statement];
    return statement instanceof ImportStatement ? statement.declarations ?? [] : [];
  });
}

function shadows(owner: Source, bindings = declarations(owner)): boolean {
  return bindings.some(binding => reserved(binding.name.text)) || owner.statements.some(statement =>
    statement instanceof ImportStatement && statement.namespaceName && reserved(statement.namespaceName.text));
}

function literal(binding: DeclarationStatement): string | undefined {
  if (!(binding instanceof VariableDeclaration) || (binding.flags & ~CommonFlags.Export) !== CommonFlags.Const ||
      binding.decorators?.length || !binding.initializer ||
      binding.type && !["i16", "u16", "i32", "u32"].some(type => simpleType(binding.type!, type))) return;
  const value = buildProofText(binding.initializer);
  // Keep only positive values representable in every allowed declaration type.
  if (value !== undefined && /^\d+$/.test(value) && Number(value) < 32768) return value;
  return undefined;
}

function signature(binding: DeclarationStatement, result: string, ...args: string[]):
    binding is FunctionDeclaration & { body: BlockStatement } {
  return binding instanceof FunctionDeclaration && binding.body instanceof BlockStatement &&
    !(binding.flags & ~CommonFlags.Export) && !binding.typeParameters?.length &&
    !binding.decorators?.some(decorator => result !== "i32" || decorator.decoratorKind !== DecoratorKind.Inline ||
      decorator.args?.length) && simpleType(binding.signature.returnType ?? undefined, result) &&
    binding.signature.parameters.length === args.length &&
    binding.signature.parameters.every((param, i) => !param.initializer && !reserved(param.name.text) && simpleType(param.type, args[i]));
}

export function* structuralScans(parser: Parser) {
  const candidates = parser.sources.filter(owner => owner.text.includes("narrow_i16x8_u") &&
    owner.text.includes("bitmask") && owner.text.includes("ctz"));
  if (!candidates.length || parser.sources.some(owner => declarations(owner).some(binding =>
    reserved(binding.name.text) && binding.decorators?.some(decorator => decorator.decoratorKind === DecoratorKind.Global))))
    return;
  const sources = new Map(parser.sources.map(owner => [owner.internalPath, owner]));
  const patterns = patternKeys();
  for (const owner of candidates) {
    const bindings = declarations(owner);
    if (shadows(owner, bindings)) continue;
    const external = new Map<string, string>();
    for (const binding of bindings) {
      const value = literal(binding);
      if (value !== undefined) external.set(binding.name.text, value);
    }
    for (const statement of owner.statements) {
      if (!(statement instanceof ImportStatement) || !statement.declarations) continue;
      const imported = sources.get(statement.internalPath);
      if (!imported || shadows(imported)) continue;
      const exported = new Map(declarations(imported).filter(bind => bind.flags & CommonFlags.Export)
        .map(bind => [bind.name.text, literal(bind)]));
      for (const binding of statement.declarations) {
        const value = exported.get(binding.foreignName.text);
        if (value !== undefined) external.set(binding.name.text, value);
      }
    }
    for (const binding of bindings) {
      if (!(binding instanceof VariableDeclaration) || binding.flags !== CommonFlags.Const ||
          !binding.initializer || binding.type && !simpleType(binding.type, "v128") ||
          binding.decorators?.some(decorator => decorator.decoratorKind !== DecoratorKind.Lazy || decorator.args?.length)) continue;
      const printed = buildProofText(binding.initializer);
      if (printed === undefined) continue;
      const init = canonicalText(printed
        .replace(identifier, name => external.get(name) ?? name));
      if (/^i16x8\.splat\(\d+\)$/.test(init)) external.set(binding.name.text, init);
    }
    for (const binding of bindings) {
      if (!signature(binding, "i32", "v128")) continue;
      const shape = patterns.get(bodyKey(binding, binding.body.statements, external) ?? "");
      if (shape && shape !== "composite") external.set(binding.name.text, "#" + shape);
    }

    // The mask prefixes and composite loops share the proven classifiers.
    // The quote and terminator handlers stay in their original order.
    const wordLoops = new Map<WhileStatement, {
      count: number; name: string; ptr: string; kind: "fullEvents" | "tokenEvents" | "quoteEvents";
    }>();
    const composites: { body: Statement[]; wide: WhileStatement; dispatch: Map<string, string> }[] = [];
    const directMask = /^((?:const|let)) ([\w$]+) = ([\w$]+)\(load<v128>\(([\w$]+)\)\)$/;
    const vectorRead = /^const ([\w$]+) = load<v128>\(([\w$]+)\)$/;
    const maskCall = /^const ([\w$]+) = ([\w$]+)\(([\w$]+)\)$/;
    for (const binding of bindings) {
      if (!signature(binding, "usize", "usize", "usize")) continue;
      const body = binding.body.statements;
      const [srcStart, srcEnd] = binding.signature.parameters.map(param => param.name.text);
      if (patterns.get(bodyKey(binding, body, external) ?? "") === "composite") {
        const wide = body[5] as WhileStatement;
        const narrow = body[6] as WhileStatement;
        const vars = body.slice(0, 5).map(stmt => (stmt as VariableStatement).declarations[0].name.text);
        const dispatch = new Map([
          ["srcStart", srcStart], ["srcEnd", srcEnd], ["depth", vars[0]], ["ptr", vars[1]],
          ["inString", vars[3]], ["srcEnd128", vars[4]],
        ]);
        const printed = buildProofText((narrow.body as BlockStatement).statements[0]);
        const first = printed && directMask.exec(canonicalText(printed));
        if (!first) continue;
        wordLoops.set(narrow, { count: 1, name: first[2], ptr: first[4], kind: "fullEvents" });
        composites.push({ body, wide, dispatch });
        continue;
      }

      // Other scanners can lower just the leading load and mask. Prove
      // that the pointer and classifier still refer to their declarations.
      if (external.has(srcStart) || external.has(srcEnd)) continue;
      const loop = body.find(stmt => stmt instanceof WhileStatement);
      if (!(loop instanceof WhileStatement) || !(loop.body instanceof BlockStatement)) continue;
      const [first, second, ...rest] = loop.body.statements;
      if (!first) continue;
      let safe = true;
      for (const statement of body) walk(statement, node => {
        if (node instanceof DeclarationStatement &&
            (node.name.text === srcStart || reserved(node.name.text) || external.has(node.name.text))) safe = false;
      });
      if (!safe) continue;
      const firstText = buildProofText(first);
      if (firstText === undefined) continue;
      const direct = directMask.exec(canonicalText(firstText));
      if (direct && direct[1] === "const" && direct[4] === srcStart && external.get(direct[3]) === "#tokenEvents") {
        wordLoops.set(loop, { count: 1, name: direct[2], ptr: srcStart, kind: "tokenEvents" });
        continue;
      }
      if (!second) continue;
      const secondText = buildProofText(second);
      if (secondText === undefined) continue;
      const load = vectorRead.exec(canonicalText(firstText));
      const mask = maskCall.exec(canonicalText(secondText));
      if (!load || !mask || load[2] !== srcStart || mask[3] !== load[1] || external.get(mask[2]) !== "#quoteEvents") continue;
      // The discarded vector temporary must have no live uses.
      const restText = rest.map(buildProofText);
      if (restText.includes(undefined) || restText.some(text => text!.match(identifier)?.includes(load[1]))) continue;
      wordLoops.set(loop, { count: 2, name: mask[1], ptr: srcStart, kind: "quoteEvents" });
    }
    for (const plan of composites) yield { owner, ...plan, wordLoops };
  }
}
