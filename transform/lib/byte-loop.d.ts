import b from "assemblyscript/binaryen";
export declare function binary(x: number, op: number): b.BinaryInfo | undefined;
export declare function constant(x: number, value: number): boolean;
export declare function local(x: number): number | undefined;
export declare function load(x: number, bytes: number): b.LoadInfo | undefined;
export declare function decrementingCounter(header: b.BlockInfo, guard: b.IfInfo): {
    counter: number;
    saved: number;
} | undefined;
export declare function countedLoop(init: number, expr: number, allowReversed?: boolean): {
    label: string;
    blocks: number;
    index: number;
    write: number;
} | undefined;
export declare function byteLoop(expr: number): {
    loop: b.LoopInfo;
    pointer: number;
    end: number;
    updates: number[];
} | undefined;
