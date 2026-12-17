import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare class CursorMapFusion extends ExpressionRewriter {
    private readonly width;
    private readonly stage;
    private readonly compactGuard;
    private readonly tuned;
    rewrites: number;
    constructor(m: b.Module, width: number, stage: boolean, compactGuard: boolean, tuned: boolean);
    protected rewrite(expr: number): number;
    private fuse;
}
