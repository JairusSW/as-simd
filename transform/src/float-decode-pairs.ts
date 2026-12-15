import { createHash } from "node:crypto";
import { ASTBuilder, FunctionDeclaration, Parser, Source, SourceKind, Tokenizer } from "assemblyscript/dist/assemblyscript.js";

type Width = 4 | 6 | 8;
type DecodeTable = "pair" | "signed" | "signed-padded";
const libraryFunction = (source: Source | undefined, name: string, ...fingerprints: string[]) => {
  const decl = source?.statements.find(node => node instanceof FunctionDeclaration && node.name.text === name);
  if (!(decl instanceof FunctionDeclaration)) return;
  const text = ASTBuilder.build(decl);
  return fingerprints.includes(createHash("sha256").update(text).digest("hex")) ? { decl, text } : undefined;
};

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

function decodePairBody(widths: string, layout: DecodeTable): string {
  if (layout !== "pair") {
    const padded = layout === "signed-padded";
    const indexShift = padded ? 3 : 2;
    return `if (${widths}) {
      const mask = u32((1 << width) - 1) << ${indexShift};
      const lo = table + usize((codes << ${indexShift}) & mask);
      const hi = table + usize((codes >> (width - ${indexShift})) & mask);
      ${padded ? "return load<u64>(lo, 4) | load<u64>(hi);"
        : "return u64(load<u32>(lo)) | (u64(load<u32>(hi)) << 32);"}
    }`;
  }
  return `if (${widths}) {
    const sign = u32(1 << (width - 1));
    const mask = sign - 1;
    const index = (codes & mask) | ((codes >> 1) & (mask << (width - 1)));
    const signs = ((codes & sign) << (16 - width)) | ((codes & (sign << width)) << (32 - 2 * width));
    const words = load<u32>(table + usize(index) * 4) | signs;
    return (u64(words & 0xffff) << 16) | (u64(words & 0xffff0000) << 32);
  }`;
}

export function specializeFloatDecodePairs(parser: Parser, widths: ReadonlySet<Width>, layout: DecodeTable = "pair"): boolean {
  const find = (name: string) => parser.sources.find(source => source.internalPath === `assembly/float/${name}` ||
    source.internalPath === `~lib/as-simd/assembly/float/${name}`);
  const owner = find("buffers");
  if (!owner) return false;
  const replacements = new Map<FunctionDeclaration, string>();
  const additions = new Map<string, string>();
  if (widths.has(4)) {
    const fp4 = libraryFunction(owner, "decodeFP4", "1f38fd00b30c76f05b3f015b9bc64f4a3a82fd528ec38acc2fd500a4d16ae500");
    const decode = libraryFunction(find("formats"), "fp4FloatBits", "4d2cdcad8fd5f85dea9954ef741c68e44653439e55bf3e080bc0f44e273a5d41");
    if (!fp4 || !decode) return false;
    const magnitudes = [0, 0.5, 1, 1.5, 2, 3, 4, 6];
    const scratch = new DataView(new ArrayBuffer(4));
    const bits = (code: number) => {
      scratch.setFloat32(0, magnitudes[code & 7] * (code & 8 ? -1 : 1));
      return BigInt(scratch.getUint32(0));
    };
    const table = Array.from({ length: 256 }, (_, i) => `0x${(bits(i) | (bits(i >> 4) << 32n)).toString(16)}`);
    additions.set("fp4DecodePairs", `function fp4DecodePairs(): usize { return memory.data<u64>([${table.join(", ")}]); }`);
    replacements.set(fp4.decl, fp4.text
      .replace("while (count >= 2)", "const pairs: usize = scaled ? 0 : fp4DecodePairs();\n  while (count >= 2)")
      .replace("storeFloatPair(dst, fp4FloatBits(word), fp4FloatBits(word >> 4), scaled, factor);", `
        if (scaled) storeFloatPair(dst, fp4FloatBits(word), fp4FloatBits(word >> 4), true, factor);
        else store<u64>(dst, load<u64>(pairs + usize(word) * 8));`));
  }
  if (widths.has(6) || widths.has(8)) {
    const tables = find("tables");
    const magnitudes = libraryFunction(tables, "smallFloatTable", "f32d441236b80906cfa9650178e5b505f8b59110d7627f99267f5f3bb5e6eed8");
    const lookup = libraryFunction(tables, "lookupFloatBits", "b316794fbd960debfa65d3f8140d482eb607241b32645db5e9590f060b64157d");
    const groups = libraryFunction(owner, "decodeGroups",
      "5522503cfc3127dd644cc2afed94eae2c167e85de9e32e4f8806ba3e5b177706",
      "c38e5841b33d7230d57833ccfa42e1cc83dd99ec34dfd5cae9e9baa98da210ba");
    const pair = libraryFunction(owner, "decodePair", "fec33bd47dc8ad06ad1f63133429a17aa38e1476f4f9c5c2a896a2cdcda99410");
    if (!magnitudes || !lookup || !groups || !pair) return false;
    const cases: string[] = [];
    for (const [format, width] of [["E2M3", 6], ["E3M2", 6], ["E4M3FN", 8], ["E5M2", 8]] as const) {
      if (!widths.has(width)) continue;
      const literal = new RegExp(`case FloatFormat\\.${format}:\\s*return memory\\.data<u16>\\(\\[([0-9,\\s]+)\\]\\)`).exec(magnitudes.text);
      const entries = literal?.[1].split(",").map(s => Number(s.trim()));
      if (!entries || entries.length !== 1 << (width - 1)) return false;
      const words = layout === "pair" ? compactTable(entries) : signedTable(entries, layout === "signed-padded");
      cases.push(`case FloatFormat.${format}: return memory.data<u32>([${words}]);`);
    }
    additions.set("compactDecodePairTable", `function compactDecodePairTable(format: FloatFormat, scaled: bool): usize {
      if (!scaled) switch (format) { ${cases.join("\n")} }
      return smallFloatTable(format);
    }`);
    replacements.set(groups.decl, groups.text.replace("smallFloatTable(format)", "compactDecodePairTable(format, scaled)"));
    const enabled = [6, 8].filter(width => widths.has(width as Width)).map(width => `width == ${width}`).join(" || ");
    replacements.set(pair.decl, pair.text.replace("const lo =", `${decodePairBody(enabled, layout)}\n    const lo =`));
  }
  if (owner.statements.some(node => node instanceof FunctionDeclaration && additions.has(node.name.text))) return false;
  const previous = parser.currentSource;
  const statements = new Map<FunctionDeclaration, FunctionDeclaration>();
  const generated: FunctionDeclaration[] = [];
  parser.currentSource = owner;
  try {
    const parse = (text: string) => parser.parseTopLevelStatement(
      new Tokenizer(new Source(SourceKind.User, owner.normalizedPath, text)));
    for (const [original, text] of replacements) {
      const node = parse(text);
      if (!(node instanceof FunctionDeclaration)) return false;
      statements.set(original, node);
    }
    for (const text of additions.values()) {
      const node = parse(text);
      if (!(node instanceof FunctionDeclaration)) return false;
      generated.push(node);
    }
  } finally {
    parser.currentSource = previous;
  }
  owner.statements = owner.statements.map(node => node instanceof FunctionDeclaration ? statements.get(node) ?? node : node);
  owner.statements.push(...generated);
  return true;
}
