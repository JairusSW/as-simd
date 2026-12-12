import b from "assemblyscript/binaryen";
export declare const compareByte: Map<number, (a: number, b: number) => boolean>;
export declare class ByteSetRewriter {
    private readonly module;
    constructor(module: b.Module);
    rewrite(expr: number): number;
    private compileSet;
}
