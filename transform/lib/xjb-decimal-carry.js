import { createHash } from "node:crypto";
import { CallExpression, FunctionDeclaration, IdentifierExpression, IntegerLiteralExpression, Node, Source, Tokenizer, } from "assemblyscript/dist/assemblyscript.js";
import { walk } from "./source-tree.js";
const path = "~lib/xjb-as/assembly/";
const implementations = [
    {
        xjb: "53e55e3d9703a4fb4107bec1ac0b189d4356440213e37029eb1b1d45bc0c68a7",
        dtoa: "71915407aa68ea907d91a8c0f6167c46990c92a5f5403a99c837767ed46acc81",
        multiply: "umul64hiCarry",
    },
    {
        xjb: "67ea6abb53b2a423bc3a273f9ccca739d9545b4bd9f3e27330322a568fe9f5e8",
        dtoa: "c6ee5ce7ec6e6067790744c85059a5947beee316492c569f72a0248928db7574",
        multiply: "umul128AddHi64",
    },
];
const helper = `
@inline function __asSimdDecimalDigitCarry(a: u64, carry: u64): u64 {
  // Split (10 * a + carry) into base-2^32 limbs. Neither partial sum
  // exceeds 11 * 2^32, so just propagate the low limb's high bits.
  const low = (a & 0xffffffff) * 10 + (carry & 0xffffffff);
  return (((a >> 32) * 10) + (carry >> 32) + (low >> 32)) >> 32;
}
`;
export function specializeXjbDecimalCarry(parser) {
    const arithmetic = parser.sources.find(source => source.internalPath === path + "xjb");
    const owner = parser.sources.find(source => source.internalPath === path + "dtoa");
    if (!arithmetic || !owner)
        return false;
    const xjbHash = createHash("sha256").update(arithmetic.text).digest("hex");
    const dtoaHash = createHash("sha256").update(owner.text).digest("hex");
    const implementation = implementations.find(({ xjb, dtoa }) => xjb === xjbHash && dtoa === dtoaHash);
    if (!implementation)
        return false;
    const calls = [];
    walk(owner, node => {
        if (node instanceof CallExpression && node.expression instanceof IdentifierExpression &&
            node.expression.text === implementation.multiply && node.args.length === 3 && !node.typeArguments?.length &&
            node.args[1] instanceof IntegerLiteralExpression && i64_to_f64(node.args[1].value) === 10)
            calls.push(node);
    });
    if (calls.length !== 2)
        return false;
    const tokenizer = new Tokenizer(new Source(0, owner.normalizedPath, helper));
    const previous = parser.currentSource;
    parser.currentSource = owner;
    try {
        const declaration = parser.parseTopLevelStatement(tokenizer);
        if (!(declaration instanceof FunctionDeclaration))
            return false;
        owner.statements.push(declaration);
        for (const call of calls) {
            call.expression = Node.createIdentifierExpression(declaration.name.text, call.expression.range);
            call.args = [call.args[0], call.args[2]];
        }
        return true;
    }
    finally {
        parser.currentSource = previous;
    }
}
