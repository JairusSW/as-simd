import { ExpressionRewriter } from "./visitor.js";
export declare class VectorOptimizer extends ExpressionRewriter {
    rewrites: number;
    private readonly byteSwaps;
    private readonly nibbleTables;
    private readonly x64;
    private readonly unrollNibbleStores;
    private readonly mergeMasks;
    private readonly tables;
    private readonly scalar;
    private readonly relaxSwizzles;
    private readonly countMasks;
    private readonly laneMagnitude;
    private readonly maskedExtrema;
    private readonly laneClamp;
    private readonly thresholds;
    private readonly composePermutations;
    private readonly packPrefixes;
    private readonly scan;
    private readonly sharedMasks;
    private readonly sentinel;
    private readonly unroll;
    private readonly bytes;
    private readonly masks;
    private readonly reduction;
    private readonly loops;
    protected visit(expr: number): number;
    protected rewrite(expr: number): number;
}
