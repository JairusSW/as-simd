import { BlockStatement, Parser, Source } from "assemblyscript/dist/assemblyscript.js";
export declare function matchUtfLengthCounters(parser: Parser): Generator<{
    owner: Source;
    body: BlockStatement;
    wide: BlockStatement;
    src: string;
    len: string;
    cursor: string;
    total: string;
}, void, unknown>;
