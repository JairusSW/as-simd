import { Source, Statement } from "assemblyscript/dist/assemblyscript.js";
export declare function lowerWordBulkLoops(source: Source, alias: string, parse: (text: string) => Statement, injected: readonly string[], modes: {
    reverse: boolean;
    patterns: boolean;
    forward: boolean;
}, globalAliases?: Iterable<string>): boolean;
