import b from "assemblyscript/binaryen";
export type LiteralLogicMode = "disabled" | "allow" | "only";
export declare function isWordLogic(expr: number): boolean;
export declare function isVectorLogic(expr: number): boolean;
export declare function synthesizeTernaryLogic(m: b.Module, func: number, root: number, memory: boolean, selectCost: 0 | 1 | 3, fourInputs?: boolean, literalMode?: LiteralLogicMode): number;
