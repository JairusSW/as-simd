import { CallExpression, Expression, IdentifierExpression } from "assemblyscript/dist/assemblyscript.js";
import type { WordHelper } from "./word-helpers.js";
export declare function wordRangeOrLane(input: Expression, reduction: string, operation: (call: CallExpression) => string | undefined, lane: (call: CallExpression) => string | undefined, literal: (expr: Expression, width: number) => number | undefined, helper: WordHelper | undefined): {
    value: IdentifierExpression;
    width: number;
    bias: number;
    limit: number;
    member: number;
    powerOfTwo: boolean;
} | undefined;
export declare function wordRange(input: Expression, reduction: string, operation: (call: CallExpression) => string | undefined, laneCall: (call: CallExpression) => readonly [string, number, string?] | undefined, helper: WordHelper | undefined, allowUnsigned: boolean, allowGeneral: boolean): {
    value: IdentifierExpression;
    types: string;
    bias: string;
    fn: string;
    outside: string;
    lastLimit: string;
    complement: boolean;
} | undefined;
