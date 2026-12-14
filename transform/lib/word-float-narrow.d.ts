import { CallExpression, Expression } from "assemblyscript/dist/assemblyscript.js";
import type { WordHelper } from "./word-helpers.js";
type Method = (expr: CallExpression) => string | undefined;
type Helper = {
    call: CallExpression;
    helper: WordHelper;
};
type Conversion = {
    value: Expression;
    fromUnsigned: boolean;
    round?: string;
    binding?: Helper;
};
export declare function floatNarrowPack(root: CallExpression, lane: Method, resolveHelper: (call: CallExpression) => WordHelper | undefined): {
    width: number;
    type: string;
    conversions: Conversion[];
} | undefined;
export {};
