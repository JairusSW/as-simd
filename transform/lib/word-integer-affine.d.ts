import { CallExpression, Expression } from "assemblyscript/dist/assemblyscript.js";
import { type AffineWidth } from "./integer-affine.js";
export declare function wordIntegerAffine(expression: CallExpression, lane: (call: CallExpression) => string | undefined, shift: (call: CallExpression) => string | undefined): {
    input: Expression;
    width: AffineWidth;
    multipliers: bigint[];
    biases: bigint[];
    biased: boolean;
    scale: string;
    cost: number;
    stages: number;
    multiplies: boolean;
} | undefined;
export declare function emitWordIntegerAffine(plan: NonNullable<ReturnType<typeof wordIntegerAffine>>, prefix: string, input: string, output: string): string;
