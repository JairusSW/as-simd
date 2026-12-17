import b from "assemblyscript/binaryen";
export declare const patternFillMinimum = 4096;
export declare const repeatCopyTileBytes = 16384;
export declare const repeatCopyTileMinimum = 262144;
export declare function repeatCopyMode(): "growth" | "tile" | "adaptive" | undefined;
export declare function forwardCopySource(dst: string, src: string, bytes: string, prefix: string, repeat: boolean): string;
export declare function uniformByte(m: b.Module, expr: number, writes: ReadonlySet<number>): number | undefined;
export declare function invariantPattern(expr: number, writes: ReadonlySet<number>): boolean;
export declare function fillPattern(m: b.Module, func: number, label: string, dst: () => number, bytes: () => number, value: number): number;
