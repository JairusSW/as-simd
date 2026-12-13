import b from "assemblyscript/binaryen";
type SignLoopSchedule = "lanes" | "end";
export declare function signLoopSchedule(preferEnd?: boolean): SignLoopSchedule | undefined;
export declare function foldWordSignLoop(m: b.Module, func: number, expr: number, schedule: SignLoopSchedule): number;
export {};
