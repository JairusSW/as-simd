import b from "assemblyscript/binaryen";
type ExitMode = "mask" | "word";
export declare function scheduleRepeatedScanExits(module: b.Module, mode: ExitMode): number;
export {};
