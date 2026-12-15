import { Source, Statement } from "assemblyscript/dist/assemblyscript.js";
export type WordBulkModes = {
    reverse: boolean;
    patterns: boolean;
    forward: boolean;
    checksum?: boolean;
    equalInputs?: boolean;
};
export declare function lowerWordBulkLoops(source: Source, alias: string, parse: (text: string) => Statement, injected: readonly string[], modes: WordBulkModes, globalAliases?: Iterable<string>): boolean;
