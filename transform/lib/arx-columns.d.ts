import { BlockStatement, Parser, Source } from "assemblyscript/dist/assemblyscript.js";
interface MixingGroup {
    lanes: number[][];
    left: number[];
    right: number[];
    turns: number[];
}
export interface Columns {
    cv: string;
    input: string;
    out: string;
    initial: string[];
    groups: MixingGroup[];
}
export declare function arxColumns(parser: Parser): Generator<{
    owner: Source;
    body: BlockStatement;
    columns: Columns;
}, void, unknown>;
export {};
