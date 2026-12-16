import { CallExpression, Expression } from "assemblyscript/dist/assemblyscript.js";
import { type AffineWidth } from "./integer-affine.js";
type LaneSelector = (call: CallExpression) => string | undefined;
export declare function wordIntegerAffine(expression: CallExpression, lane: LaneSelector, shift: LaneSelector): {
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
export declare function wordIntegerProductSum(expression: CallExpression, lane: LaneSelector, resolve: (value: Expression) => Expression): {
    left: Expression;
    right: Expression;
    op: string;
    width: AffineWidth;
    scale: "mul";
    biased: boolean;
    biases: bigint[];
    multipliers: bigint[];
} | undefined;
export declare function emitWordIntegerAffine(plan: Pick<NonNullable<ReturnType<typeof wordIntegerAffine>>, "width" | "biased" | "scale" | "biases" | "multipliers">, prefix: string, input: string, output: string): string;
export {};
