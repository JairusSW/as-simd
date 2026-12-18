import { type I64ProductSchedule } from "./target.js";
import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare const i64LaneShiftOps: ReadonlyMap<number, number>;
export declare function shiftI64Lane(m: b.Module, op: number, word: number, count: number): number;
export declare function shiftRuntimeI64Lane(m: b.Module, op: number, word: number, count: number): number;
export declare function selectWord(m: b.Module, yes: number, no: number, mask: number, saved: number): number;
export declare function splitSharedSeed(module: b.Module, func: number, value: number): {
    setup: number;
    result: number;
} | undefined;
export declare function matchI64LaneRotate(value: b.BinaryInfo, temporary?: (index: number) => boolean): {
    input: number;
    distance: number;
} | undefined;
type VariableRotate = {
    input: number;
    count: number;
    right: boolean;
    assignment?: b.LocalSetInfo;
};
export declare function matchVariableRotate(value: b.BinaryInfo): VariableRotate | undefined;
export declare class LocalReadCounts extends ExpressionRewriter {
    readonly counts: Map<number, number>;
    complete: boolean;
    scan(func: number): void;
    protected visit(expr: number): number;
    protected rewrite(expr: number): number;
}
export declare function mixedRuntimeShiftMode(): "mixed" | "gp" | undefined;
export declare function exposeProductInputs(module: b.Module, allProducts?: boolean, runtimeShiftChainsOnly?: boolean): void;
export declare function mixedLaneStore(m: b.Module, func: number, expr: number, allowDefaultRotates?: boolean, tuneTwoInputs?: boolean, tuneRotateMixer?: boolean, averagePeriod?: 2 | 4, productSchedule?: I64ProductSchedule, pipelineSeed?: "mixed" | "words", maskedSeed?: {
    mode: "vector" | "words";
    tunedInputs?: number;
    allGp: boolean;
    splitStores: boolean;
    parallelMask: boolean;
}): {
    body: number;
    period: number;
    interleaveInputs?: readonly number[];
} | undefined;
export {};
