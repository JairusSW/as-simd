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
