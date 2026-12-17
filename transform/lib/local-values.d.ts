import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
export declare const isLocalGet: (expr: number) => boolean;
export declare const localIndex: (expr: number) => number;
export declare class LocalValues extends ExpressionRewriter {
    protected readonly func: number;
    private readonly prologue;
    private readonly initializers;
    private readonly earlyReads;
    protected readonly writes: Map<number, number[]>;
    protected readonly firstLocal: number;
    protected complete: boolean;
    constructor(m: b.Module, func: number);
    protected visit(expr: number): number;
    protected rewrite(expr: number): number;
    constant(expr: number): number;
}
