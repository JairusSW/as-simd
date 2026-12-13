import { Parser, Source } from "assemblyscript/dist/assemblyscript.js";
export declare function fp4Source(parser: Parser): Source | undefined;
export declare function fp4PairSource(compact: boolean): string;
export declare function specializeFp4PairTable(parser: Parser, owner: Source, compact: boolean): boolean;
