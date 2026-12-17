import b from "assemblyscript/binaryen";
export declare const compareByte: Map<number, (a: number, b: number) => boolean>;
export declare class ByteSetRewriter {
    private readonly module;
    private readonly compactRotated;
    private readonly rotated;
    private readonly clamped;
    private readonly project;
    constructor(module: b.Module, compactRotated?: boolean, projectedDefault?: "off" | "ranges" | "full");
    rewrite(expr: number, func?: number): number;
    private compileSet;
}
