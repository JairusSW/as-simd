import { createHash } from "node:crypto";
import {
  ASTBuilder, BlockStatement, FunctionDeclaration, ImportStatement, Parser, Source,
  SourceKind, Tokenizer,
} from "assemblyscript/dist/assemblyscript.js";

const sources = new Map([
  ["poly1305", "2a2f477fa93d8e0067cc539cbcdab70d31b6aa395ffcb4b141e3acec805e9dbf"],
  ["./util", "543f353ac67ef57b2544d8c319857e9909b44932e3c9bfc4b115b6279d647ea4"],
  ["../common/const", "bd9e87a7b1bba20591d8214848f70d89bcff50c81dfaf5e83dbc2b85f972106c"],
]);

function matches(source: Source | undefined, name: string): boolean {
  return !!source && createHash("sha256").update(ASTBuilder.build(source)).digest("hex") === sources.get(name);
}

function packedBlocks(factorWrap: boolean): string {
  const limbs = [0, 1, 2, 3, 4];
  const pair = (name: string, ptr: string, limb: number) => `
    const ${name}Pair${limb} = load<u32>(${ptr}, ${4 * limb});
    ${name === "h" ? "let" : "const"} ${name}${limb} = u64(${name}Pair${limb} & 0xffff) +
      u64((${name}Pair${limb} & 0xffff0000) >> 3);`;

  // For radix 2^26, a product at limb 5 wraps with weight 5 modulo 2^130 - 5.
  // The clamped key and the one carry limb keep all five-product sums below 2^60.
  const products = limbs.map(i => {
    const direct = limbs.slice(0, i + 1).map(j => `h${j} * r${i - j}`).join(" + ");
    const wrapped = limbs.slice(i + 1).map(j => `h${j} * ${factorWrap ? "r" : "q"}${i + 5 - j}`).join(" + ");
    const tail = wrapped ? (factorWrap ? ` + (${wrapped}) * 5` : " + " + wrapped) : "";
    return `let d${i} = ${direct}${tail};`;
  });

  return `
function __asSimdPoly1305Words(): void {
  if (!_finished && m == poly1305InputPtr && bytes >= 32 &&
      u64(mpos) + bytes <= u64(POLY1305_INPUT_LENGTH) &&
      u64(m) + mpos + bytes <= (u64(memory.size()) << 16)) {
    const mask: u64 = 0x3ffffff;
    const high: u64 = _fin ? 0 : 1 << 24;
    ${limbs.map(i => pair("h", "_h", i)).join("\n")}
    ${limbs.map(i => pair("r", "_r", i)).join("\n")}
    ${factorWrap ? "" : limbs.slice(1).map(i => `const q${i} = r${i} * 5;`).join("\n")}
    let ptr = m + mpos;
    const blocks = bytes >> 4;
    for (let i: u32 = 0; i < blocks; ++i) {
      const lo = load<u64>(ptr);
      const hi = load<u64>(ptr, 8);
      h0 += lo & mask;
      h1 += (lo >> 26) & mask;
      h2 += ((lo >> 52) | (hi << 12)) & mask;
      h3 += (hi >> 14) & mask;
      h4 += (hi >> 40) | high;
      ${products.join("\n")}
      ${limbs.slice(0, -1).map(i => `d${i + 1} += d${i} >> 26; h${i} = d${i} & mask;`).join("\n")}
      h4 = d4 & mask;
      h0 += (d4 >> 26) * 5;
      h1 += h0 >> 26;
      h0 &= mask;
      ptr += 16;
    }
    // The existing finish and tail paths expect ten 13-bit limbs with
    // only limb 1 allowed to have an extra carry.
    ${limbs.slice(1, -1).map(i => `h${i + 1} += h${i} >> 26; h${i} &= mask;`).join("\n")}
    h0 += (h4 >> 26) * 5;
    h4 &= mask;
    ${limbs.map(i => `store<u32>(_h, u32(h${i} & 0x1fff) | (u32(h${i} >> 13) << 16), ${4 * i});`).join("\n")}
    return;
  }
}
`;
}

export function packPoly1305Words(parser: Parser, factorWrap: boolean): number {
  const byPath = new Map(parser.sources.map(source => [source.internalPath, source]));
  let changed = 0;
  for (const source of parser.sources) {
    if (!source.internalPath.endsWith("/poly1305") || !matches(source, "poly1305")) continue;
    const imports = source.statements.filter(node => node instanceof ImportStatement);
    if (!["./util", "../common/const"].every(name => {
      const imported = imports.find(node => node instanceof ImportStatement && node.path.value === name);
      return imported instanceof ImportStatement && matches(byPath.get(imported.internalPath), name);
    })) continue;
    const fn = source.statements.find(node => node instanceof FunctionDeclaration && node.name.text === "_blocks");
    if (!(fn instanceof FunctionDeclaration) || !(fn.body instanceof BlockStatement)) continue;
    const synthetic = new Source(SourceKind.User, source.normalizedPath, packedBlocks(factorWrap));
    const previous = parser.currentSource;
    try {
      parser.currentSource = source;
      const replacement = parser.parseTopLevelStatement(new Tokenizer(synthetic));
      if (!(replacement instanceof FunctionDeclaration) || !(replacement.body instanceof BlockStatement)) continue;
      fn.body.statements.unshift(...replacement.body.statements);
      changed++;
    } finally {
      parser.currentSource = previous;
    }
  }
  return changed;
}
