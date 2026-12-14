import { CallExpression, Expression, FunctionDeclaration } from "assemblyscript/dist/assemblyscript.js";
export declare function wordBiasChain(node: CallExpression, method: (call: CallExpression) => string | undefined): {
    bits: 8 | 16;
    signed: boolean;
    type: string;
    offsets: number[];
    input: Expression;
} | undefined;
export declare function foldWordSaturatedBiases(fn: FunctionDeclaration, method: (call: CallExpression) => string | undefined): void;
