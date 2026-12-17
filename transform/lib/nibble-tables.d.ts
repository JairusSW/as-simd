import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare function nibbleTableStore(m: b.Module, func: number, expr: number): number;
export declare class PackedByteMaps extends ExpressionRewriter {
    rewrites: number;
    protected rewrite(expr: number): number;
    protected visit(expr: number): number;
}
export declare function nibbleTableBlock(m: b.Module, func: number, expr: number): number;
export declare function nibbleTableRegisterMap(m: b.Module, func: number, expr: number): number;
export declare function hasNibbleTableRegisterMap(m: b.Module, expr: number): boolean;
export declare function packedNibbleRegisterMap(expr: number): {
    anchor: number;
    emit: (m: b.Module, func: number, input: () => number) => number;
} | undefined;
export declare function packedWordRegisterMap(m: b.Module, func: number, expr: number): number;
export declare function hasPackedWordRegisterMap(expr: number): boolean;
export declare function packedWordExpressionPlan(expr: number): {
    input: number;
    emit: (m: b.Module, func: number, input: () => number) => number;
} | undefined;
export declare function nibbleTableExpressionPlan(expr: number): {
    input: number;
    emit: (m: b.Module, _func: number, input: () => number) => number;
} | undefined;
