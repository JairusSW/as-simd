import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare function fuseHalfwordFields(m: b.Module, expr: number): number;
export declare function relaxedByteDotAdd(m: b.Module, input: number, weights: number, accumulator: number): number;
export declare function signedByteBias(m: b.Module, input: number): number;
export declare function byteDotsEnabled(m: b.Module): boolean;
export declare function adlerByteDotSchedule(m: b.Module): "weights" | "both" | undefined;
export declare function constantBytes(m: b.Module, expr: number): number[] | undefined;
type BoundedLocal = (index: number) => boolean;
export declare function boundedByteLocals(m: b.Module, func: number): Set<number>;
type StrictDotSchedule = "pack" | "shuffle" | "guard";
export declare function strictByteDotSchedule(m: b.Module): StrictDotSchedule | undefined;
export declare class StrictByteDots extends ExpressionRewriter {
    private readonly schedule;
    rewrites: number;
    constructor(module: b.Module, schedule: StrictDotSchedule);
    protected visit(expr: number): number;
    private unsignedSamples;
    protected rewrite(expr: number): number;
    private lowerIfBounded;
    private lower;
}
export declare class BaseByteDots extends ExpressionRewriter {
    private readonly splitHalves;
    private readonly mixed;
    rewrites: number;
    private scanned;
    private localReads;
    constructor(module: b.Module, splitHalves: boolean, mixed?: boolean);
    protected rewrite(expr: number): number;
}
export declare function fuseByteDifferences(m: b.Module, expr: number): number;
export declare function fuseConstantBytePairs(m: b.Module, expr: number): number;
export declare function fuseNarrowByteDots(m: b.Module, expr: number, local?: BoundedLocal, lookups?: boolean): number;
export declare function widenRelaxedByteDots(m: b.Module, expr: number, local?: BoundedLocal, lookups?: boolean): number;
export declare function accumulateRelaxedByteDots(m: b.Module, expr: number, local?: BoundedLocal, lookups?: boolean): number;
export declare function splitByteDotLoop(m: b.Module, func: number, expr: number, local?: BoundedLocal): number;
export declare function fusePairwiseProduct(module: b.Module, reduction: b.UnaryInfo, expr: number): number;
export {};
