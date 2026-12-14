import { BlockStatement, CallExpression, Expression, ForStatement, FunctionDeclaration, Statement, WhileStatement } from "assemblyscript/dist/assemblyscript.js";
export declare function wordStreamName(expr: Expression): string | undefined;
type WordStream = {
    loop: WhileStatement;
    call: CallExpression;
    dst: string;
    cursors: string[];
    blocks: string;
};
type IndexedWordStream = Omit<WordStream, "loop" | "cursors"> & {
    loop: ForStatement;
    index: string;
    pointer: (expr: Expression) => string | undefined;
};
export type WordStreamSetup = {
    loop: WhileStatement | ForStatement;
    setup: Statement;
    parent?: BlockStatement;
    replace?: boolean;
};
export declare function wordStreamLoops(fn: FunctionDeclaration, count: number): WordStream[];
export declare function wordStreamSetup({ loop, dst, blocks }: WordStream, sources: readonly string[], helper: string, statement: (text: string) => Statement): WordStreamSetup;
export declare function wordIndexedStreams(fn: FunctionDeclaration): IndexedWordStream[];
export declare function wordIndexedSetup({ loop, index, dst, blocks }: IndexedWordStream, sources: readonly string[], helper: string, statement: (text: string) => Statement, ordered?: string): WordStreamSetup;
export {};
