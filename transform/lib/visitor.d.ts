import binaryen from "assemblyscript/binaryen";
type ExpressionRef = binaryen.ExpressionRef;
type Module = binaryen.Module;
export declare abstract class ExpressionRewriter {
    protected readonly module: Module;
    expressions: number;
    protected currentFunction: number;
    constructor(module: Module);
    run(): void;
    runFunction(func: number): void;
    protected visitCondition(expr: ExpressionRef): ExpressionRef;
    protected visit(expr: ExpressionRef): ExpressionRef;
    protected abstract rewrite(expr: ExpressionRef): ExpressionRef;
}
export {};
