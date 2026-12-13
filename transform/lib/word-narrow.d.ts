import { CallExpression, FunctionDeclaration } from "assemblyscript/dist/assemblyscript.js";
type Method = (expr: CallExpression) => string | undefined;
type NarrowOptions = {
    averages?: boolean;
    differences?: boolean;
    gains?: boolean;
    wrapping?: boolean;
    saturation?: boolean;
    weighted?: boolean;
};
export declare function foldWordNarrowing(fn: FunctionDeclaration, injected: readonly string[], operation: Method, lane: Method, shift: Method, options: NarrowOptions): {
    average: boolean;
    gain: boolean;
    wrapping: boolean;
    saturation: boolean;
    weighted: boolean;
};
export {};
