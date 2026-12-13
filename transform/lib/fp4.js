import { createHash } from "node:crypto";
import { ASTBuilder, CallExpression, FunctionDeclaration, IdentifierExpression, Node, Source, Tokenizer, } from "assemblyscript/dist/assemblyscript.js";
import { walk } from "./source-tree.js";
const fingerprints = {
    fp4WordDot: "04873d4d2ba6201b4ff778ec8b80f61905aba15797805f0b407e669b553c75e7",
    dotFP4Block: "560cec33fb811602245b8f51125d9634affac547bb008e8453aec9e9fe1bb5b1",
    dotFP4: "5580fc8d9c6c3ea05ec26ad09a738e2aeb1e407c85c87fecde67dad4ab9f62b5",
};
export function fp4Source(parser) {
    return parser.sources.find(source => source.internalPath === "assembly/float/dot" ||
        source.internalPath === "~lib/as-simd/assembly/float/dot");
}
export function fp4PairSource(compact) {
    const magnitudes = [0, 1, 2, 3, 4, 6, 8, 12];
    const value = (code) => magnitudes[code & 7] * (code & 8 ? -1 : 1);
    const stride = compact ? 64 : 256;
    const table = Array.from({ length: 256 * stride }, (_, i) => {
        const x = Math.floor(i / stride);
        const packedY = i % stride;
        const y = compact ? ((packedY & 0b111000) << 1) | (packedY & 7) : packedY;
        return value(x) * value(y) + value(x >> 4) * value(y >> 4);
    });
    const rows = Array.from({ length: table.length / 32 }, (_, i) => "    " + table.slice(32 * i, 32 * (i + 1)).join(", ") + ",");
    return `
@inline function fp4WordDot(x: u32, y: u32, table: usize): i32 {
  const left = ${compact ? "x ^ (y & 0x88888888)" : "x"};
  const right = ${compact ? "(y & 0x07070707) | ((y & 0x70707070) >> 1)" : "y"};
  return fp4Pair(left, right, table) + fp4Pair(left >> 8, right >> 8, table) +
    fp4Pair(left >> 16, right >> 16, table) + fp4Pair(left >> 24, right >> 24, table);
}

@inline function fp4Pair(x: u32, y: u32, table: usize): i32 {
  const index = ((x & 255) << ${compact ? 6 : 8}) | (y & ${stride - 1});
  return load<i16>(table + (index << 1));
}

function fp4PairProductTable(): usize {
  return memory.data<i16>([
${rows.join("\n")}
  ]);
}
`.trim();
}
export function specializeFp4PairTable(parser, owner, compact) {
    const matched = [];
    for (const [name, fingerprint] of Object.entries(fingerprints)) {
        const index = owner.statements.findIndex(node => node instanceof FunctionDeclaration && node.name.text === name);
        if (index < 0)
            return false;
        const declaration = owner.statements[index];
        if (createHash("sha256").update(ASTBuilder.build(declaration)).digest("hex") !== fingerprint)
            return false;
        matched.push({ index, declaration });
    }
    const replacements = [];
    for (const { declaration } of matched.slice(1)) {
        walk(declaration, node => {
            if (node instanceof CallExpression && node.expression instanceof IdentifierExpression &&
                node.expression.text === "fp4ProductTable" && node.args.length === 0)
                replacements.push(node);
        });
    }
    if (replacements.length !== 2)
        return false;
    if (owner.statements.some(node => node instanceof FunctionDeclaration &&
        (node.name.text === "fp4Pair" || node.name.text === "fp4PairProductTable")))
        return false;
    const previous = parser.currentSource;
    const tokenizer = new Tokenizer(new Source(0, owner.normalizedPath, fp4PairSource(compact)));
    const generated = [];
    parser.currentSource = owner;
    try {
        for (let i = 0; i < 3; i++) {
            const declaration = parser.parseTopLevelStatement(tokenizer);
            if (!(declaration instanceof FunctionDeclaration))
                return false;
            generated.push(declaration);
        }
    }
    finally {
        parser.currentSource = previous;
    }
    owner.statements.splice(matched[0].index, 1, ...generated);
    for (const call of replacements)
        call.expression = Node.createIdentifierExpression("fp4PairProductTable", call.expression.range);
    return true;
}
