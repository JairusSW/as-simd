import b from "assemblyscript/binaryen";
import { LocalValues } from "./local-values.js";
import { ExpressionRewriter } from "./visitor.js";
type LocalFacts = () => LocalValues;
export declare function foldModularLanes(m: b.Module, expr: number, prior?: b.LocalSetInfo, facts?: LocalFacts): number;
export declare function foldModularStores(m: b.Module, block: number, facts?: LocalFacts): number;
export declare class ModularLanes extends ExpressionRewriter {
    rewrites: number;
    private locals?;
    private readonly facts;
    runFunction(func: number): void;
    protected rewrite(expr: number): number;
}
export {};
