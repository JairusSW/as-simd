import { CallExpression, Expression } from "assemblyscript/dist/assemblyscript.js";
import type { WordHelper } from "./word-helpers.js";
export declare function floatStreamLiteral(literal: Expression, type: string): string | undefined;
export declare function floatStreamMap(expr: CallExpression, prefix: string, vector: (call: CallExpression) => string | undefined, lane: (call: CallExpression) => string | undefined, resolveHelper: (call: CallExpression) => WordHelper | undefined): {
    type: "f32" | "f64";
    sources: string[];
    operations: string[];
    emit(inputs: readonly string[], name: string, statements: string[]): string;
} | undefined;
