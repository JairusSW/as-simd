import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare const i64LaneShiftOps: ReadonlyMap<number, number>;
export declare function shiftI64Lane(m: b.Module, op: number, word: number, count: number): number;
export declare class LocalReadCounts extends ExpressionRewriter {
    readonly counts: Map<number, number>;
    complete: boolean;
    scan(func: number): void;
    protected visit(expr: number): number;
    protected rewrite(expr: number): number;
}
export declare function mixedLaneStore(m: b.Module, func: number, expr: number, allowDefaultRotates?: boolean): {
    body: number;
    period: number;
} | undefined;
