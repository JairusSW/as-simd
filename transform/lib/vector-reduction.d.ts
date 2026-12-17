import b from "assemblyscript/binaryen";
export declare function foldThresholdUnion(m: b.Module, union: number, writes?: ReadonlySet<number>): number;
export declare function preserves(expr: number, read: number): boolean;
export declare function maskedExtremum(m: b.Module, expr: number): number;
export declare function armBitselect(m: b.Module, expr: number): number;
export declare function fuseMaskedStore(m: b.Module, block: number): boolean;
export declare class VectorReductionRewriter {
    private readonly module;
    private readonly fuseDots;
    constructor(module: b.Module);
    fusePositiveDifference(expr: number, measuredOnly?: boolean): number;
    fuseAbsoluteDifference(expr: number): number;
    fuseExtremum(expr: number): number;
    rewrite(expr: number): number;
}
