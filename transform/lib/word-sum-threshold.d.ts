import { CallExpression, Expression } from "assemblyscript/dist/assemblyscript.js";
export declare function wordSumThreshold(compare: Expression, lane: (call: CallExpression) => string | undefined, literal: (expr: Expression, width: number) => number | undefined): {
    operands: Expression[];
    type: string;
    width: number;
    subtract: boolean;
    invert: boolean;
    sum: number;
} | undefined;
