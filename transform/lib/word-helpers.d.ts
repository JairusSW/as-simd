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
export declare function wordEqualityHelpers(source: Source, operands: (result: Expression) => readonly Expression[] | undefined, aliases: ReadonlyMap<string, string> | undefined): Map<string, number>;
export declare function wordHelpers(source: Source, resultTypes: readonly string[], aliases?: ReadonlyMap<string, string>): Map<string, WordHelper>;
