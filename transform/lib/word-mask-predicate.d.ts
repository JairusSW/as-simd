import { CallExpression, type Expression } from "assemblyscript/dist/assemblyscript.js";
type Halves = [bigint, bigint];
export type WordMaskTest = {
    width: number;
    keep: Halves;
    expected: Halves;
    pattern: number;
    changedBit: number;
};
export type WordMaskPredicate = {
    test: WordMaskTest;
    operands: Expression[];
    guards?: {
        lanes: Halves;
        sign: Halves;
        bias: Halves;
    };
};
export declare function selectedMaskPredicate(test: WordMaskTest, expr: Expression, lane: (call: CallExpression) => string | undefined): WordMaskPredicate | undefined;
export declare function wordMaskPredicateHalf(plan: WordMaskPredicate, a: string, b: string, half: 0 | 1): string;
export {};
