import b from "assemblyscript/binaryen";
export declare function isVectorLogic(expr: number): boolean;
export declare function synthesizeTernaryLogic(m: b.Module, func: number, root: number, memory: boolean, selectCost: 1 | 3): number;
