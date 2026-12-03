import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare function crcFoldingEnabled(): boolean;
export declare class ScalarCrcRewriter extends ExpressionRewriter {
    protected rewrite(expr: number): number;
}
export declare function foldCrc16(m: b.Module, func: number, expr: number): number;
