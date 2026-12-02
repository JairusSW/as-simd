import { ExpressionRewriter } from "./visitor.js";
export declare class ByteSetRewriter extends ExpressionRewriter {
    protected rewrite(expr: number): number;
    protected visit(expr: number): number;
    private compileSet;
}
