import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare class CopyChecksums extends ExpressionRewriter {
    private readonly allowBulk;
    private readonly indexedSchedule?;
    rewrites: number;
    private readonly copies;
    constructor(module: b.Module, allowBulk?: boolean, indexedSchedule?: "1" | "paired" | undefined);
    protected rewrite(expr: number): number;
    private specialize;
}
