import { CallExpression, FunctionDeclaration } from "assemblyscript/dist/assemblyscript.js";
type Method = (expr: CallExpression) => string | undefined;
export declare function foldWordNarrowing(fn: FunctionDeclaration, injected: readonly string[], operation: Method, lane: Method, shift: Method, averages: boolean, differences: boolean, gains?: boolean, wrapping?: boolean): {
    average: boolean;
    gain: boolean;
    wrapping: boolean;
};
export {};
