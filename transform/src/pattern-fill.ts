import b from "assemblyscript/binaryen";
import { local } from "./byte-loop.js";

const splats = new Set([
  b.SplatVecI16x8, b.SplatVecI32x4, b.SplatVecI64x2, b.SplatVecF32x4, b.SplatVecF64x2,
]);
const raw = b as unknown as { _BinaryenFunctionAddVar(func: number, type: number): number };
export const patternFillMinimum = 4096;
export const repeatCopyTileBytes = 16384;
export const repeatCopyTileMinimum = 262144;

export function repeatCopyMode(): "growth" | "tile" | "adaptive" | undefined {
  const mode = process.env["AS_SIMD_REPEAT_COPY"];
  if (mode === "1") return "growth";
  if (mode === "tile" || mode === "adaptive") return mode;
  return undefined;
}

/** AssemblyScript generator for an in-bounds copy in the original forward order. */
export function forwardCopySource(dst: string, src: string, bytes: string, prefix: string, repeat: boolean): string {
  const direct = `memory.copy(${dst}, ${src}, ${bytes});`;
  if (!repeat) return direct;
  const written = prefix + "Written", left = prefix + "Left";
  const available = prefix + "Available", chunk = prefix + "Chunk";
  const gap = prefix + "Gap", tile = prefix + "Tile", ready = prefix + "Ready";
  const expand = (tiled: boolean) => {
    const setup = tiled ? `const ${gap} = ${dst} - ${src};
      let ${tile} = ${gap};
      while (${tile} < ${repeatCopyTileBytes}) ${tile} <<= 1;` : "";
    const cap = tiled ? `const ${ready} = ${gap} + ${written};
        const ${available} = ${ready} < ${tile} ? ${ready} : ${tile};`
      : `const ${available} = ${dst} - ${src} + ${written};`;
    return `${setup}
      let ${written}: usize = 0;
      while (${written} < ${bytes}) {
        const ${left} = ${bytes} - ${written};
        ${cap}
        const ${chunk} = ${left} < ${available} ? ${left} : ${available};
        memory.copy(${dst} + ${written}, ${src}, ${chunk});
        ${written} += ${chunk};
      }`;
  };
  const mode = repeatCopyMode();
  const propagate = mode === "adaptive" ?
    `if (${bytes} >= ${repeatCopyTileMinimum}) { ${expand(true)} } else { ${expand(false)} }` :
    expand(mode === "tile");
  return `if (${dst} <= ${src} || ${dst} - ${src} >= ${bytes}) { ${direct} } else { ${propagate} }`;
}

export function uniformByte(m: b.Module, expr: number, writes: ReadonlySet<number>): number | undefined {
  const value = b.getExpressionInfo(expr);
  if (value.id === b.ConstId) {
    const bytes = (value as b.ConstInfo).value;
    if (Array.isArray(bytes) && bytes.length === 16 && bytes.every(byte => byte === bytes[0]))
      return m.i32.const(bytes[0]);
  } else if (value.id === b.UnaryId) {
    const splat = value as b.UnaryInfo;
    if (splat.op !== b.SplatVecI8x16) return;
    const source = local(splat.value);
    if (source !== undefined ? !writes.has(source) : b.getExpressionId(splat.value) === b.ConstId)
      return m.copyExpression(splat.value);
  }
  return undefined;
}

export function invariantPattern(expr: number, writes: ReadonlySet<number>): boolean {
  const value = b.getExpressionInfo(expr);
  if (value.type !== b.v128) return false;
  if (value.id === b.ConstId || value.id === b.LocalGetId) return true;
  if (value.id !== b.UnaryId) return false;
  const splat = value as b.UnaryInfo;
  if (!splats.has(splat.op)) return false;
  const scalar = b.getExpressionInfo(splat.value);
  return scalar.id === b.ConstId ||
    (scalar.id === b.LocalGetId && !writes.has((scalar as b.LocalGetInfo).index));
}

/** Grow a seeded span by copying only bytes that have already been filled. */
export function fillPattern(m: b.Module, func: number, label: string,
  dst: () => number, bytes: () => number, value: number): number {
  const filled = raw._BinaryenFunctionAddVar(func, b.i32);
  const chunk = raw._BinaryenFunctionAddVar(func, b.i32);
  const i = m.i32;
  const get = (n: number) => m.local.get(n, b.i32);
  const rest = () => i.sub(bytes(), get(filled));
  const seed = 64;
  return m.block(null, [
    ...[0, 16, 32, 48].map(offset => m.v128.store(offset, 1, dst(), m.copyExpression(value))),
    m.local.set(filled, i.const(seed)),
    m.loop(label, m.block(null, [
      m.local.set(chunk, m.select(i.lt_u(get(filled), rest()), get(filled), rest())),
      m.memory.copy(i.add(dst(), get(filled)), dst(), get(chunk)),
      m.local.set(filled, i.add(get(filled), get(chunk))),
      m.br(label, i.lt_u(get(filled), bytes())),
    ])),
  ]);
}
