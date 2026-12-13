import { CallExpression, FunctionDeclaration } from "assemblyscript/dist/assemblyscript.js";
type Method = (expr: CallExpression) => string | undefined;
export declare function foldWordAverages(fn: FunctionDeclaration, injected: readonly string[], operation: Method, lane: Method, shift: Method): boolean;
export {};
