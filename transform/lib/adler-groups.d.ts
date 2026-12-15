import b from "assemblyscript/binaryen";
export declare function preferredAdlerNarrowSchedule(m: b.Module): "mix4" | "vec4" | undefined;
export declare function packedAdlerWeight16(m: b.Module, even: number, firstPairs: number, pairs: number): number;
export declare function groupAdler(m: b.Module, slot: (type: number) => number, label: string, pointer: number, end: number, sum: number, total: number, delta?: number): number;
