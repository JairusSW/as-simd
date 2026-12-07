import b from "assemblyscript/binaryen";
export declare function groupVectorStores(m: b.Module, func: number, body: number[], count: number, savedCount: number, label: string, factor: number, i16PairOnly: boolean, copyStore: (store: number, offsets: Map<number, number>, index: number) => number): number;
