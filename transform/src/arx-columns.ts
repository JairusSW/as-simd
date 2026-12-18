import {
  ASTBuilder, BlockStatement, CommonFlags, DeclarationStatement, DecoratorKind, FunctionDeclaration,
  ImportStatement, Parser, Source, Statement, VariableDeclaration, VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { simpleType } from "./source-tree.js";

const identifier = "[A-Za-z_$][\\w$]*";
const simpleName = new RegExp(`^${identifier}$`);
const builtins = new Set(["load", "store", "rotr", "memory", "usize", "i32", "u32", "u64", "v128", "i32x4", "i8x16"]);
const reserved = (name: string) => builtins.has(name) || name.startsWith("__asSimdBlakeRot");

function text(statement: Statement): string {
  return ASTBuilder.build(statement).replace(/\s/g, "");
}

function single(statement: Statement | undefined, flags: CommonFlags, type?: string): VariableDeclaration | undefined {
  if (!(statement instanceof VariableStatement) || statement.declarations.length !== 1) return;
  const [variable] = statement.declarations;
  if (variable.flags !== flags || variable.decorators?.length || !variable.initializer ||
      (type ? !simpleType(variable.type ?? undefined, type) : variable.type)) return;
  return variable;
}

function initializer(variable: VariableDeclaration): string {
  return ASTBuilder.build(variable.initializer!).replace(/\s/g, "");
}

function names(source: Source): DeclarationStatement[] {
  return source.statements.flatMap(statement => {
    if (statement instanceof VariableStatement) return statement.declarations;
    if (statement instanceof DeclarationStatement) return [statement];
    if (statement instanceof ImportStatement) return statement.declarations ?? [];
    return [];
  });
}

function shadows(source: Source): boolean {
  return names(source).some(declaration => reserved(declaration.name.text)) ||
    source.statements.some(statement => statement instanceof ImportStatement &&
      !!statement.namespaceName && reserved(statement.namespaceName.text));
}

function literalConstants(source: Source | undefined): VariableDeclaration[] {
  if (!source || shadows(source)) return [];
  return names(source).filter((declaration): declaration is VariableDeclaration =>
    declaration instanceof VariableDeclaration &&
    (declaration.flags & ~CommonFlags.Export) === CommonFlags.Const && !declaration.decorators?.length &&
    simpleType(declaration.type ?? undefined, "u32") && !!declaration.initializer &&
    /^\d+$/.test(initializer(declaration)) && Number(initializer(declaration)) <= 0xffffffff);
}

function rotations(source: Source): Map<string, number> {
  const found = new Map<string, number>();
  for (const declaration of source.statements) {
    if (!(declaration instanceof FunctionDeclaration) || !(declaration.body instanceof BlockStatement) ||
        declaration.flags || declaration.typeParameters?.length || declaration.body.statements.length !== 1 ||
        declaration.decorators?.some(decorator => decorator.decoratorKind !== DecoratorKind.Inline || decorator.args?.length) ||
        !simpleType(declaration.signature.returnType ?? undefined, "u32")) continue;
    const [arg] = declaration.signature.parameters;
    if (declaration.signature.parameters.length !== 1 || arg.initializer ||
        !simpleType(arg.type, "u32") || reserved(arg.name.text)) continue;
    const body = /^returnrotr<u32>\(([^,]+),(\d+)\)$/.exec(text(declaration.body.statements[0]));
    if (!body || body[1] !== arg.name.text) continue;
    const distance = Number(body[2]);
    if (distance > 0 && distance < 32) found.set(declaration.name.text, distance);
  }
  return found;
}

const load = new RegExp(`^load<(u32|u64)>\\((${identifier})(?:,(\\d+))?\\)$`);
const store = new RegExp(`^store<u32>\\((${identifier}),(${identifier})\\^(${identifier})(?:,(\\d+))?\\)$`);
const add = new RegExp(`^(${identifier})\\+=(${identifier})(?:\\+(${identifier}))?$`);
const rotate = new RegExp(`^(${identifier})=(${identifier})\\((${identifier})\\^(${identifier})\\)$`);

function read(variable: VariableDeclaration, type: "u32" | "u64", offset: number): string | undefined {
  const match = load.exec(initializer(variable));
  if (match?.[1] === type && Number(match[3] ?? 0) === offset) return match[2];
  return undefined;
}

function stateWord(value: string, constants: Set<string>, scalar32: Set<string>, scalar64: Set<string>): string | undefined {
  if (constants.has(value) || scalar32.has(value) || /^\d+$/.test(value) && Number(value) <= 0xffffffff)
    return `<i32>${value}`;
  const cast = /^u32\(([^()]+?)(>>32)?\)$/.exec(value);
  if (!cast || !(scalar32.has(cast[1]) && !cast[2] || scalar64.has(cast[1]))) return;
  return cast[2] ? `<i32>(${cast[1]} >> 32)` : `<i32>${cast[1]}`;
}

// Every row is a permutation, so the chains in one group have disjoint
// read and write sets. Only the read-only message words can be shared.
interface MixingGroup {
  /** Original lane chosen from each of the four state vectors. */
  lanes: number[][];
  left: number[];
  right: number[];
  turns: number[];
}

export interface Columns {
  cv: string;
  input: string;
  out: string;
  initial: string[];
  groups: MixingGroup[];
}

function group(steps: string[], state: string[], message: string[], turns: Map<string, number>): MixingGroup | undefined {
  const lanes: number[][] = [[], [], [], []];
  const left: number[] = [], right: number[] = [];
  let distances: number[] = [];
  for (let column = 0; column < 4; column++) {
    const base = column * 8;
    const a0 = add.exec(steps[base]), a1 = add.exec(steps[base + 4]);
    const c0 = add.exec(steps[base + 2]), c1 = add.exec(steps[base + 6]);
    const d0 = rotate.exec(steps[base + 1]), d1 = rotate.exec(steps[base + 5]);
    const b0 = rotate.exec(steps[base + 3]), b1 = rotate.exec(steps[base + 7]);
    if (!a0 || !a1 || !c0 || !c1 || !d0 || !d1 || !b0 || !b1) return;
    const [, a, b, x] = a0;
    const [, c, d] = c0;
    const rotation = [d0, b0, d1, b1].map(call => turns.get(call[2]) ?? 0);
    if (!x || !a1[3] || [a1[1], a1[2], c1[1], c1[2]].join(" ") !== [a, b, c, d].join(" ") ||
        c0[3] || c1[3] || rotation.includes(0) ||
        [d0, b0, d1, b1].some((call, i) => call[1] !== (i % 2 ? b : d) ||
          call[3] !== call[1] || call[4] !== (i % 2 ? c : a))) return;
    if (column && rotation.some((bits, i) => bits !== distances[i])) return;
    distances = rotation;
    const from = [a, b, c, d].map((name, row) => state.slice(row * 4, row * 4 + 4).indexOf(name));
    if (from.includes(-1) || lanes.some((row, i) => row.includes(from[i]))) return;
    for (let i = 0; i < 4; i++) lanes[i][from[0]] = from[i];
    left[from[0]] = message.indexOf(x);
    right[from[0]] = message.indexOf(a1[3]);
    if (left[from[0]] < 0 || right[from[0]] < 0) return;
  }
  return { lanes, left, right, turns: distances };
}

function match(body: BlockStatement, fn: FunctionDeclaration, constants: Set<string>, turns: Map<string, number>): Columns | undefined {
  const pointers = new Set<string>(), scalar32 = new Set<string>(), scalar64 = new Set<string>();
  const bindings = new Set(turns.keys());
  function bind(name: string): boolean {
    if (reserved(name) || constants.has(name) || bindings.has(name) || !simpleName.test(name)) return false;
    bindings.add(name);
    return true;
  }
  for (const param of fn.signature.parameters) {
    const name = param.name.text;
    if (param.initializer || !bind(name)) return;
    if (simpleType(param.type, "usize")) pointers.add(name);
    else if (simpleType(param.type, "u32")) scalar32.add(name);
    else if (simpleType(param.type, "u64")) scalar64.add(name);
    else return;
  }
  const steps = body.statements;
  // Amortize the SIMD setup over at least sixteen scalar mixing chains.
  if (steps.length < 32 + 32 * 4 + 8 || steps.length > 48 + 32 * 32 + 8) return;
  const state: string[] = [], initial: string[] = [];
  let cv: string | undefined;
  for (let i = 0; i < 16; i++) {
    const word = single(steps[i], CommonFlags.Let, "u32");
    if (!word || !bind(word.name.text)) return;
    state.push(word.name.text);
    if (i < 8) {
      const pointer = read(word, "u32", 4 * i);
      if (!pointer || !pointers.has(pointer) || cv && pointer !== cv) return;
      cv = pointer;
    } else {
      const scalar = stateWord(initializer(word), constants, scalar32, scalar64);
      if (!scalar) return;
      initial.push(scalar);
    }
  }
  let pos = 16;
  let input: string | undefined;
  const message: string[] = [];
  for (let i = 0; i < 16; ) {
    const step = steps[pos++];
    const pair = single(step, CommonFlags.Const) ?? single(step, CommonFlags.Const, "u64");
    const word = single(step, CommonFlags.Const, "u32") ?? single(step, CommonFlags.Let, "u32");
    const pointer = pair ? read(pair, "u64", i * 4) : word && read(word, "u32", i * 4);
    if (!pointer || !pointers.has(pointer) || input && input !== pointer) return;
    input = pointer;
    if (pair) {
      if (i === 15 || !bind(pair.name.text)) return;
      for (const shift of ["", ">>32"]) {
        const next = steps[pos++];
        const half = single(next, CommonFlags.Const) ?? single(next, CommonFlags.Let) ??
          single(next, CommonFlags.Const, "u32") ?? single(next, CommonFlags.Let, "u32");
        if (!half || initializer(half) !== `u32(${pair.name.text}${shift})` || !bind(half.name.text)) return;
        message.push(half.name.text);
        i++;
      }
    } else {
      if (!word || !bind(word.name.text)) return;
      message.push(word.name.text);
      i++;
    }
  }
  const end = steps.length - 8;
  if (end < pos + 32 * 4 || (end - pos) % 32) return;
  const groups: MixingGroup[] = [];
  for (; pos < end; pos += 32) {
    const operations = steps.slice(pos, pos + 32).map(text);
    const mixer = group(operations, state, message, turns);
    if (!mixer) return;
    groups.push(mixer);
  }
  let out: string | undefined;
  for (let i = 0; i < 8; i++) {
    const write = store.exec(text(steps[end + i]));
    if (!write || !pointers.has(write[1]) || out && write[1] !== out ||
        write[2] !== state[i] || write[3] !== state[i + 8] || Number(write[4] ?? 0) !== i * 4) return;
    out = write[1];
  }
  if (cv && input && out) return { cv, input, out, initial, groups };
  return undefined;
}

export function* arxColumns(parser: Parser) {
  const owners = parser.sources.filter(source => source.text.includes("rotr") && source.text.includes("store"));
  if (!owners.length || parser.sources.some(source => names(source).some(declaration =>
    reserved(declaration.name.text) && declaration.decorators?.some(decorator => decorator.decoratorKind === DecoratorKind.Global))))
    return;
  const sources = new Map(parser.sources.map(source => [source.internalPath, source]));
  for (const owner of owners) {
    if (shadows(owner)) continue;
    const turns = rotations(owner);
    if (!turns.size) continue;
    const constants = new Set(literalConstants(owner).map(declaration => declaration.name.text));
    for (const statement of owner.statements) {
      if (!(statement instanceof ImportStatement) || !statement.declarations) continue;
      const exported = new Set(literalConstants(sources.get(statement.internalPath))
        .filter(declaration => declaration.flags & CommonFlags.Export).map(declaration => declaration.name.text));
      for (const declaration of statement.declarations)
        if (exported.has(declaration.foreignName.text)) constants.add(declaration.name.text);
    }
    for (const fn of owner.statements) {
      if (!(fn instanceof FunctionDeclaration) || !(fn.body instanceof BlockStatement) ||
          (fn.flags & ~CommonFlags.Export) || fn.typeParameters?.length || fn.decorators?.length ||
          !simpleType(fn.signature.returnType ?? undefined, "void")) continue;
      const columns = match(fn.body, fn, constants, turns);
      if (columns) yield { owner, body: fn.body, columns };
    }
  }
}
