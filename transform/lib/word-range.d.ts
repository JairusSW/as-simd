import { CallExpression, Expression, IdentifierExpression } from "assemblyscript/dist/assemblyscript.js";
import type { WordHelper } from "./word-helpers.js";
export declare function signedWordRange(input: Expression, reduction: string, operation: (call: CallExpression) => string | undefined, laneCall: (call: CallExpression) => readonly [string, number, string?] | undefined, helper?: WordHelper): {
    value: IdentifierExpression;
    type: string;
    lastLower: string;
    bias: string;
    outside: string;
    lastLimit: string;
} | undefined;
