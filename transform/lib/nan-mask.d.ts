import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
type Mode = "1" | "2" | "3";
type Width = 32 | 64;
declare class LocalFacts extends ExpressionRewriter {
    private readonly func;
    private readonly prologue;
    private readonly initializers;
    private readonly earlyReads;
    private readonly writes;
    private readonly signless;
    private readonly firstLocal;
    private readonly snapshots;
    private readonly snapshotWrites;
    private complete;
    constructor(m: b.Module, func: number);
    protected visit(expr: number): number;
    protected rewrite(expr: number): number;
    constant(expr: number): number;
    magnitude(expr: number, width: Width): boolean;
    unmasked(expr: number, width: Width): number;
    installSnapshots(): void;
}
export declare function lowerNaNMask(m: b.Module, expr: number, func: number, mode: Mode, facts?: () => LocalFacts): number;
export declare class NaNMasks extends ExpressionRewriter {
    private readonly mode;
    rewrites: number;
    private facts?;
    constructor(module: b.Module, mode: Mode);
    runFunction(func: number): void;
    private finishFunction;
    protected rewrite(expr: number): number;
}
export {};
