import { Parser, Source, Statement, WhileStatement } from "assemblyscript/dist/assemblyscript.js";
export declare function structuralScans(parser: Parser): Generator<{
    wordLoops: Map<WhileStatement, {
        count: number;
        name: string;
        ptr: string;
        kind: "fullEvents" | "tokenEvents" | "quoteEvents";
    }>;
    body: Statement[];
    wide: WhileStatement;
    dispatch: Map<string, string>;
    owner: Source;
}, void, unknown>;
