import b from "assemblyscript/binaryen";
export type CleanWordSetting = "4" | "8" | "16" | "entry8" | "window8" | "window8k";
export declare function cleanWordSetting(): CleanWordSetting | undefined;
export declare function groupCleanWords(m: b.Module, fn: number, expr: number, setting: CleanWordSetting): number;
