import { Parser, Source } from "assemblyscript/dist/assemblyscript.js";
export declare function matchingChainSafeSources(parser: Parser, file: string | undefined, digest: string, requiredFunction?: string): Iterable<Source>;
