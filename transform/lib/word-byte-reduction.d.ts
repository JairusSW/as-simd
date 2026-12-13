import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare class WordByteReduction extends ExpressionRewriter {
    rewrites: number;
    protected rewrite(expr: number): number;
    private fold;
}
type ByteBatchSchedule = 1 | 4 | "jsc" | "wago";
export declare function byteBatchSchedule(speedBuild: boolean): ByteBatchSchedule | undefined;
export declare class BatchByteCounts extends ExpressionRewriter {
    private readonly schedule;
    rewrites: number;
    constructor(module: b.Module, schedule: ByteBatchSchedule);
    protected rewrite(expr: number): number;
}
export {};
