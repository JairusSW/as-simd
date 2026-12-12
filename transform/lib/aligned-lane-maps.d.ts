import b from "assemblyscript/binaryen";
export declare function alignLaneMap(m: b.Module, func: number, body: readonly number[], count: number, saved: number, label: string, { width, minBlocks, maxSources, wideLanes }: {
    width: number;
    minBlocks: number;
    maxSources: number;
    wideLanes: boolean;
}, fallback: () => number): number;
