import { createHash } from "node:crypto";
import {
  ASTBuilder, CallExpression, FunctionDeclaration, IdentifierExpression, ImportStatement,
  Node, Parser, Source, SourceKind, Tokenizer,
} from "assemblyscript/dist/assemblyscript.js";
import { walk } from "./source-tree.js";

const fingerprints = {
  fp4WordDot: "04873d4d2ba6201b4ff778ec8b80f61905aba15797805f0b407e669b553c75e7",
  dotFP4BlockQuarterUnits: "6c26e285701a85b93151524bb10b6da9b57e9807c68d36aa28be0eeb047e23d8",
  dotFP4: "5580fc8d9c6c3ea05ec26ad09a738e2aeb1e407c85c87fecde67dad4ab9f62b5",
};
const oldBlockFingerprint = "560cec33fb811602245b8f51125d9634affac547bb008e8453aec9e9fe1bb5b1";
const helperFingerprints = new Map([
  ["fp4Twice", "d108c2f23a5750ef681f20b48e91c3633d74c311dd018dd7cfcce8882a0d95ab"],
  ["pairProducts", "679e907e64aa41b298944291399f13e0233694c63288cfbdbca817d4a91eb716"],
  ["fp4LaneSums", "42028a1dca49707bbe1daf8d4233f2f3b306c5ce9ff0193215cf73bc61e46b7f"],
  ["accumulateByteProducts", "a1f96215f06fe7212ec283e0687d9e41d04218f84d0386072f4cb81b42f91351"],
  ["accumulateFP4", "1bd03225845b5fcbfd460bca4f870577283910e71cda4193d09e4f7cd9bf4fbf"],
  ["sumFP4Lanes", "4450fd1838ea1c24a45359e3687fb6d8c5eb6bc58a9b1b6832327a5fce651f58"],
  ["fp4LookupFour", "45e584b28bc604d25b75a35e26408d39183e75218724950c5ea68dcc63dad3ea"],
]);
const productTableFingerprint = "78ab14c2a2a74e3513a067d9326fd2c94a6e1292bf147245729e0dd048f2ab44";

function matches(declaration: FunctionDeclaration | undefined, expected: string): boolean {
  return !!declaration && createHash("sha256").update(ASTBuilder.build(declaration)).digest("hex") === expected;
}

export function fp4Source(parser: Parser): Source | undefined {
  return parser.sources.find(source => {
    const functions = new Map(source.statements
      .filter((node): node is FunctionDeclaration => node instanceof FunctionDeclaration)
      .map(node => [node.name.text, node]));
    if (!Object.entries(fingerprints).every(([name, expected]) => {
      const declaration = functions.get(name) ??
        (name === "dotFP4BlockQuarterUnits" ? functions.get("dotFP4Block") : undefined);
      const signature = declaration?.name.text === "dotFP4Block" ? oldBlockFingerprint : expected;
      return matches(declaration, signature);
    }) || ![...helperFingerprints].every(([name, expected]) => matches(functions.get(name), expected))) return false;
    const imported = source.statements.find((node): node is ImportStatement =>
      node instanceof ImportStatement &&
      !!node.declarations?.some(declaration => declaration.name.text === "fp4ProductTable"));
    const tables = parser.sources.find(owner => owner.internalPath === imported?.internalPath);
    const product = tables?.statements.find((node): node is FunctionDeclaration =>
      node instanceof FunctionDeclaration && node.name.text === "fp4ProductTable");
    return matches(product, productTableFingerprint);
  });
}

const magnitudes = [0, 1, 2, 3, 4, 6, 8, 12];
const value = (code: number) => magnitudes[code & 7] * (code & 8 ? -1 : 1);

export function fp4PairSource(compact: boolean, foldHigh = false): string {
  const indexBits = compact ? 6 : foldHigh ? 7 : 8;
  const stride = 1 << indexBits;
  const table = Array.from({ length: 256 * stride }, (_, i) => {
    const x = Math.floor(i / stride);
    const packedY = i % stride;
    const y = compact ? ((packedY & 0b111000) << 1) | (packedY & 7) : packedY;
    return value(x) * value(y) + value(x >> 4) * value(y >> 4);
  });
  const rows = Array.from({ length: table.length / 32 }, (_, i) =>
    "    " + table.slice(32 * i, 32 * (i + 1)).join(", ") + ",");
  return `
@inline function fp4WordDot(x: u32, y: u32, table: usize): i32 {
  const left = ${compact ? "x ^ (y & 0x88888888)" : foldHigh ? "x ^ (y & 0x80808080)" : "x"};
  const right = ${compact ? "(y & 0x07070707) | ((y & 0x70707070) >> 1)" : "y"};
  return fp4Pair(left, right, table) + fp4Pair(left >> 8, right >> 8, table) +
    fp4Pair(left >> 16, right >> 16, table) + fp4Pair(left >> 24, right >> 24, table);
}

@inline function fp4Pair(x: u32, y: u32, table: usize): i32 {
  const index = ((x & 255) << ${indexBits}) | (y & ${stride - 1});
  return load<i16>(table + (index << 1));
}

function fp4PairProductTable(): usize {
  return memory.data<i16>([
${rows.join("\n")}
  ]);
}
`.trim();
}

function fp4RadixSource(): string {
  // Two signed digits in each lookup. The second table reverses the
  // nibble order so the polynomial product's center is a dot product.
  const table = Array.from({ length: 512 }, (_, i) => {
    const x = value(i & 15), y = value((i >> 4) & 15);
    return i < 256 ? x + 65536 * y : y + 65536 * x;
  });
  const rows = Array.from({ length: 32 }, (_, i) =>
    "    " + table.slice(16 * i, 16 * (i + 1)).join(", ") + ",");
  // Each of the two products uses radix 2^16. The combined lower
  // coefficients have magnitude less than half the place of the dot
  // coefficient, so rounding extracts that coefficient exactly. The
  // eight products sum to at most 1152, which fits in its signed field.
  return `
@inline function fp4WordDot(x: u32, y: u32, table: usize): i32 {
  const lo = fp4Pair(x, y, table);
  const hi = fp4Pair(x >> 16, y >> 16, table);
  return i32(i64(lo + hi + 0x800000000000) >> 48);
}

@inline function fp4Pair(x: u32, y: u32, table: usize): u64 {
  const a = u64(i64(load<i32>(table + ((x & 255) << 2)))) +
    (u64(i64(load<i32>(table + (((x >> 8) & 255) << 2)))) << 32);
  const reversed = table + 1024;
  const b = u64(i64(load<i32>(reversed + (((y >> 8) & 255) << 2)))) +
    (u64(i64(load<i32>(reversed + ((y & 255) << 2)))) << 32);
  return a * b;
}

function fp4PairProductTable(): usize {
  return memory.data<i32>([
${rows.join("\n")}
  ]);
}
`.trim();
}

export function specializeFp4PairTable(parser: Parser, owner: Source,
  mode: "compact" | "direct" | "radix" | "sign-fold"): boolean {
  if (fp4Source(parser) !== owner) return false;
  const matched = [];
  for (let [name, fingerprint] of Object.entries(fingerprints)) {
    const find = (name: string) =>
      owner.statements.findIndex(node => node instanceof FunctionDeclaration && node.name.text === name);
    let index = find(name);
    if (index < 0 && name === "dotFP4BlockQuarterUnits") {
      index = find("dotFP4Block");
      fingerprint = oldBlockFingerprint;
    }
    if (index < 0) return false;
    const declaration = owner.statements[index] as FunctionDeclaration;
    if (createHash("sha256").update(ASTBuilder.build(declaration)).digest("hex") !== fingerprint) return false;
    matched.push({ index, declaration });
  }

  const replacements: CallExpression[] = [];
  for (const { declaration } of matched.slice(1)) {
    walk(declaration, node => {
      if (node instanceof CallExpression && node.expression instanceof IdentifierExpression &&
          node.expression.text === "fp4ProductTable" && node.args.length === 0) replacements.push(node);
    });
  }
  if (replacements.length !== 2) return false;
  if (owner.statements.some(node => node instanceof FunctionDeclaration &&
      (node.name.text === "fp4Pair" || node.name.text === "fp4PairProductTable"))) return false;
  const previous = parser.currentSource;
  const replacement = mode === "radix" ? fp4RadixSource() : fp4PairSource(mode === "compact", mode === "sign-fold");
  const tokenizer = new Tokenizer(new Source(SourceKind.User, owner.normalizedPath, replacement));
  const generated: FunctionDeclaration[] = [];
  parser.currentSource = owner;
  try {
    for (let i = 0; i < 3; i++) {
      const declaration = parser.parseTopLevelStatement(tokenizer);
      if (!(declaration instanceof FunctionDeclaration)) return false;
      generated.push(declaration);
    }
  } finally {
    parser.currentSource = previous;
  }

  owner.statements.splice(matched[0].index, 1, ...generated);
  for (const call of replacements)
    call.expression = Node.createIdentifierExpression("fp4PairProductTable", call.expression.range);
  return true;
}
