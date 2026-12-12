import { CallExpression, Expression } from "assemblyscript/dist/assemblyscript.js";
import type { WordHelper } from "./word-helpers.js";
export declare const scalarReadBuiltins: ReadonlySet<string>;
export declare function wordLaneRead(call: CallExpression, injected: readonly string[]): {
    input: Expression;
    type: string;
    width: number;
    lane: number;
} | undefined;
export declare function horizontalWordSum(helper: WordHelper | undefined, injected: readonly string[]): boolean;
