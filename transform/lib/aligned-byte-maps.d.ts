import b from "assemblyscript/binaryen";
export declare function alignByteMap(m: b.Module, func: number, body: readonly number[], count: number, saved: number, label: string, { width, minBlocks, maxSources }: {
    width: number;
    minBlocks: number;
    maxSources: number;
}, fallback: () => number): number;
