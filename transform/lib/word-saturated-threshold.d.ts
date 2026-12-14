import { CallExpression, Expression, FunctionDeclaration } from "assemblyscript/dist/assemblyscript.js";
export declare function wordBiasLiteral(expr: Expression, width: number, method: (call: CallExpression) => string | undefined): number | undefined;
export declare function foldWordExtremaThresholds(fn: FunctionDeclaration, method: (call: CallExpression) => string | undefined): void;
export declare function foldWordSaturatedThresholds(fn: FunctionDeclaration, method: (call: CallExpression) => string | undefined): void;
