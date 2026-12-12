import { CallExpression, Expression, FunctionDeclaration } from "assemblyscript/dist/assemblyscript.js";
type Operation = (call: CallExpression) => string | undefined;
type Resolve = (input: Expression) => Expression;
export declare function groupedWordPopcount(expr: Expression, lane: Operation, resolve?: Resolve): {
    words: CallExpression;
    pairs: CallExpression;
    input: Expression;
    bytes: CallExpression;
} | undefined;
export declare function exposeWordPopcountChains(fn: FunctionDeclaration, lane: Operation, vector: Operation, shift: Operation, wideCounts: boolean): Map<CallExpression, Expression>;
export {};
