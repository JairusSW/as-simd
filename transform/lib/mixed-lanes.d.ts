import b from "assemblyscript/binaryen";
export declare const i64LaneShiftOps: ReadonlyMap<number, number>;
export declare function shiftI64Lane(m: b.Module, op: number, word: number, count: number): number;
export declare function mixedLaneStore(m: b.Module, func: number, expr: number, allowDefaultRotates?: boolean): {
    body: number;
    period: number;
} | undefined;
