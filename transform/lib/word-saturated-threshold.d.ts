import { CallExpression, Expression, FunctionDeclaration, IdentifierExpression } from "assemblyscript/dist/assemblyscript.js";
export declare function wordBiasLiteral(expr: Expression, width: number, method: (call: CallExpression) => string | undefined): number | undefined;
export declare function foldWordSelectedLabelThresholds(fn: FunctionDeclaration, lane: (call: CallExpression) => string | undefined, vector: (call: CallExpression) => string | undefined, local: (expr: IdentifierExpression) => Expression | undefined): void;
export declare function foldWordExtremaThresholds(fn: FunctionDeclaration, method: (call: CallExpression) => string | undefined): void;
export declare function foldWordSaturatedThresholds(fn: FunctionDeclaration, method: (call: CallExpression) => string | undefined): void;
