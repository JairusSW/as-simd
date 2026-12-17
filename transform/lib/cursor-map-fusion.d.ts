import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare class CursorMapFusion extends ExpressionRewriter {
    private readonly width;
    private readonly stage;
    private readonly compactGuard;
    private readonly tuned;
    private readonly gpBlocks;
    private readonly bytes;
    private readonly pairs;
    rewrites: number;
    readonly rewrittenFunctions: Set<number>;
    constructor(m: b.Module, width: number, stage: boolean, compactGuard: boolean, tuned: boolean, gpBlocks?: number, bytes?: 8 | 16, pairs?: boolean);
    protected rewrite(expr: number): number;
    private fuse;
}
