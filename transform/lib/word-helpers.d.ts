import { Expression, Source } from "assemblyscript/dist/assemblyscript.js";
export type WordHelper = {
    params: string[];
    writes: {
        name: string;
        value: Expression;
    }[];
    result: Expression;
};
export declare function wordHelpers(source: Source): Map<string, WordHelper>;
