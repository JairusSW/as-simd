import { CallExpression, Expression } from "assemblyscript/dist/assemblyscript.js";
import type { WordHelper } from "./word-helpers.js";
export declare const scalarReadBuiltins: ReadonlySet<string>;
export declare function wordLaneRead(call: CallExpression, injected: readonly string[]): {
    input: Expression;
    type: string;
    width: number;
    lane: number;
} | undefined;
export declare function wordLaneInsert(call: CallExpression, injected: readonly string[]): {
    input: Expression;
    type: string;
    lane: number;
    value: Expression;
} | undefined;
export declare function wordLaneMemory(call: CallExpression): {
    store: boolean;
    ptr: Expression;
    input: Expression;
    type: string;
    width: number;
    half: string;
    shift: number;
    immediate: number;
    alignment: number;
} | undefined;
export declare function horizontalWordSum(helper: WordHelper | undefined, injected: readonly string[]): boolean;
export declare function widenedWordSumInput(arg: Expression, method: (call: CallExpression) => string | undefined, helper?: WordHelper): {
    input: Expression;
    bytes: boolean;
} | undefined;
