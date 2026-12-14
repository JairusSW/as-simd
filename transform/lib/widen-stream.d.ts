import b from "assemblyscript/binaryen";
export declare function scheduleWideningStream(m: b.Module, func: number, body: number[], count: number, savedCount: number, label: string, width: number, selection: "pairs" | "zip" | "repeat" | "jsc", maximumInputs: number): number;
