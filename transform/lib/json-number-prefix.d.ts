import { Parser } from "assemblyscript/dist/assemblyscript.js";
export type JsonNumberPrefix = "word" | "peel";
export declare function scheduleJsonNumberPrefix(parser: Parser, mode: JsonNumberPrefix): boolean;
