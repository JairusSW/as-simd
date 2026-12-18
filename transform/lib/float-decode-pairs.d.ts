import { Parser } from "assemblyscript/dist/assemblyscript.js";
type Width = 6 | 8;
type DecodeTable = "pair" | "signed" | "signed-padded";
export declare function specializeFloatDecodePairs(parser: Parser, widths: ReadonlySet<Width>, layout?: DecodeTable): boolean;
export {};
