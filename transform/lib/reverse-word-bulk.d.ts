import { Source, Statement } from "assemblyscript/dist/assemblyscript.js";
export declare function lowerBackwardWordLoops(source: Source, alias: string, parse: (text: string) => Statement, injected: readonly string[], globalAliases?: Iterable<string>): boolean;
