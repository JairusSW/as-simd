import b from "assemblyscript/binaryen";
export declare function tunedAsciiRuns(): boolean;
export declare function tunedX64Validator(): boolean;
export declare function asciiRunMode(): string;
export declare function asciiGroupingEnabled(): boolean;
export declare function groupAsciiRuns(m: b.Module, func: number, expr: number): number;
