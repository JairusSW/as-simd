import { BlockStatement, CallExpression, Expression } from "assemblyscript/dist/assemblyscript.js";
export declare function boundedPredicateCounters(body: BlockStatement, capsWithMin: boolean, isZero: (expr: Expression | null, width: string) => boolean, update: (call: CallExpression) => {
    increment: boolean;
    width: string;
    value: Expression;
} | undefined): WeakSet<CallExpression>;
