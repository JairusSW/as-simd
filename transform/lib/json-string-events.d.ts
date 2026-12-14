import { Parser } from "assemblyscript/dist/assemblyscript.js";
export type JsonStringEvents = "pair" | "tail" | "both" | "long" | "long-gp";
export declare function scheduleJsonStringEvents(parser: Parser, mode: JsonStringEvents): boolean;
