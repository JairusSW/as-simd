import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare class WordByteReduction extends ExpressionRewriter {
    rewrites: number;
    protected rewrite(expr: number): number;
    private fold;
}
type BatchLayout = 1 | 4 | "compact" | "compact2" | "compact4" | "cursor4" | "cursor-compact4";
type ByteBatchSchedule = BatchLayout | "jsc" | "wago" | "wago-compact";
export declare function byteBatchSchedule(speedBuild: boolean): ByteBatchSchedule | undefined;
export declare class BatchByteCounts extends ExpressionRewriter {
    private readonly schedule;
    rewrites: number;
    private readonly requestedBanks;
    constructor(module: b.Module, schedule: ByteBatchSchedule);
    protected rewrite(expr: number): number;
    private layout;
}
export {};
