import { Expression, Source } from "assemblyscript/dist/assemblyscript.js";
export type WordHelper = {
    params: string[];
    writes: {
        name: string;
        value: Expression;
    }[];
    result: Expression;
    returnType: string;
};
export declare function wordHelpers(source: Source, resultTypes: readonly string[]): Map<string, WordHelper>;
