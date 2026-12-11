import b from "assemblyscript/binaryen";
export declare function groupVectorStores(m: b.Module, func: number, body: number[], count: number, savedCount: number, label: string, factor: number | "auto", kind: "all" | "i16-pair" | "bitwise" | "loads" | "loads-desc" | "bitwise-loads-desc" | "mixed" | "gp", copyStore: (store: number, offsets: Map<number, number>, index: number) => number): number;
