import { BlockStatement, Parser, Source, WhileStatement } from "assemblyscript/dist/assemblyscript.js";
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
    body: BlockStatement;
    plan: CleanCopy;
    bound: string | undefined;
}, void, unknown>;
export declare function scheduleBoundedCopies(parser: Parser, schedule: BulkCopySchedule): boolean;
export type BulkCopySchedule = "full" | "tiled";
export declare function lowerCleanCopy(parser: Parser, owner: Source, plan: CleanCopy, parent: BlockStatement, bound?: string, schedule?: BulkCopySchedule): boolean;
