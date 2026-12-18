import { Parser, Source, WhileStatement } from "assemblyscript/dist/assemblyscript.js";
export interface CleanCopy {
    loop: WhileStatement;
    src: string;
    dst: string;
    markers: number[];
    threshold: number;
    signed: boolean;
    reject?: {
        mask: number;
        value: number;
    };
}
export declare function cleanCopyRuns(parser: Parser): Generator<{
    owner: Source;
    plan: CleanCopy;
}, void, unknown>;
export declare function lowerCleanCopy(parser: Parser, owner: Source, plan: CleanCopy): boolean;
