import b from "assemblyscript/binaryen";
export declare function alignLaneMap(m: b.Module, func: number, body: readonly number[], count: number, saved: number, label: string, { width, minBlocks, maxSources, wideLanes, unaryOps, side, unarySide, aliasMode, outline }: {
    width: number;
    minBlocks: number;
    maxSources: number;
    wideLanes: boolean;
    unaryOps: boolean;
    side: "shared" | "load" | "store" | "either";
    unarySide?: "store" | "either";
    aliasMode: "disjoint" | "allow" | "require";
    outline?: boolean;
}, fallback: () => number, scheduleInterior?: () => number): number;
