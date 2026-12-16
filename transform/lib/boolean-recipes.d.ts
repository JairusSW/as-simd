export declare const columns: number[];
export type LogicOp = "and" | "andnot" | "or" | "xor" | "not" | "select";
export type LogicRecipe = {
    kind: "input";
    index: number;
    bits: number;
    cost: 0;
} | {
    kind: "constant";
    bits: number;
    cost: 0;
} | {
    kind: "operator";
    op: LogicOp;
    args: LogicRecipe[];
    bits: number;
    cost: number;
};
export declare function logicValue(op: LogicOp, a: number, b?: number, mask?: number, full?: number): number;
export declare function booleanRecipes(selectCost: 0 | 1 | 3): ReadonlyMap<number, LogicRecipe>;
