import { CallExpression, Expression, IdentifierExpression } from "assemblyscript/dist/assemblyscript.js";
import type { WordHelper } from "./word-helpers.js";
export declare function wordLaneEquality(input: Expression, reduction: string, operation: (call: CallExpression) => string | undefined, laneCall: (call: CallExpression) => readonly [string, number, string?] | undefined, helper: WordHelper | undefined, halfwordsOnly: boolean): {
    value: IdentifierExpression;
    args: string[];
    types: string;
} | undefined;
