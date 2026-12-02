import b from "binaryen";
export declare class ByteSetRewriter {
    private readonly module;
    constructor(module: b.Module);
    rewrite(expr: number): number;
    private compileSet;
}
