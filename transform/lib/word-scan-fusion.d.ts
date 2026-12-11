import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare function wordScanSetting(speedBuild: boolean): string | undefined;
export declare class WordScanFusion extends ExpressionRewriter {
    private readonly schedule;
    rewrites: number;
    constructor(module: b.Module, schedule: string);
    protected rewrite(expr: number): number;
    private emit;
    private pack;
    private residual;
    private batched;
}
