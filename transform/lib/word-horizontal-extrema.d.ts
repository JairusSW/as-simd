import { FunctionDeclaration, Source, Statement } from "assemblyscript/dist/assemblyscript.js";
import { type WordStreamSetup } from "./word-stream-loop.js";
type Scalar = "i32" | "u32";
type Shape = {
    type: Scalar;
    lane: string;
    comparator: "min" | "max";
    width: number;
};
type Helper = Shape & {
    vectorParam: number;
};
export declare function wordExtremaHelpers(source: Source, injected: readonly string[]): Map<string, Helper>;
export declare function streamWordExtrema(fn: FunctionDeclaration, prefix: string, mode: string, helpers: ReadonlyMap<string, Helper>, injected: readonly string[], shadowed: ReadonlySet<string>, definitions: string[], statement: (text: string) => Statement): WordStreamSetup[];
export {};
