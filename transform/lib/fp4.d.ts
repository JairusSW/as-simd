import { Parser, Source } from "assemblyscript/dist/assemblyscript.js";
export declare function fp4Source(parser: Parser): Source | undefined;
export declare function fp4PairSource(compact: boolean, foldHigh?: boolean): string;
export declare function specializeFp4PairTable(parser: Parser, owner: Source, mode: "compact" | "direct" | "radix" | "sign-fold"): boolean;
