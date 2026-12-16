import { CallExpression, Expression } from "assemblyscript/dist/assemblyscript.js";
import { type AffineWidth } from "./integer-affine.js";
type LaneSelector = (call: CallExpression) => string | undefined;
type WordConstructor = (call: CallExpression) => AffineWidth | undefined;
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
export declare function wordProductScale(value: Expression, lane: LaneSelector, constructor: WordConstructor): {
    width: AffineWidth;
    lanes: bigint[];
} | undefined;
export declare function wordIntegerProductSum(expression: CallExpression, lane: LaneSelector, constructor: WordConstructor, resolve: (value: Expression) => Expression): {
    left: Expression;
    right: Expression;
    coefficients: Expression[];
    op: string;
    width: AffineWidth;
    multipliers: bigint[];
} | undefined;
export declare function emitWordIntegerProduct(plan: NonNullable<ReturnType<typeof wordIntegerProductSum>>, prefix: string, input: string, output: string): string;
export declare function packedProductScale(width: AffineWidth, values: readonly bigint[]): [string, string];
export declare function emitWordIntegerAffine(plan: Pick<NonNullable<ReturnType<typeof wordIntegerAffine>>, "width" | "biased" | "scale" | "biases" | "multipliers">, prefix: string, input: string, output: string): string;
export {};
