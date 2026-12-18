import { BlockStatement, CallExpression, Expression, ForStatement, FunctionDeclaration, Statement, VariableStatement, WhileStatement } from "assemblyscript/dist/assemblyscript.js";
export declare function wordStreamName(expr: Expression): string | undefined;
type WordStream = {
    loop: WhileStatement;
    call: CallExpression;
    dst: string;
    cursors: string[];
    blocks: string;
    aliases: ReadonlyMap<string, Expression>;
};
type IndexedWordStream = Omit<WordStream, "loop" | "cursors" | "aliases"> & {
    loop: ForStatement;
    parent: BlockStatement;
    index: string;
    first: string | undefined;
    type: "i32" | "u32" | "usize";
    byteStride: boolean;
    pointer: (expr: Expression) => string | undefined;
    locals: readonly {
        name: string;
        initializer: Expression;
        statement: VariableStatement;
    }[];
};
export type WordStreamSetup = {
    loop: WhileStatement | ForStatement;
    setup: Statement;
    parent?: BlockStatement;
    replace?: boolean;
};
export type WordCursorLayout = "forward" | "end" | "relative";
export declare function wordCursorLayout(tuned?: boolean): WordCursorLayout | undefined;
export declare function emitWordCursorLoop(cursors: readonly string[], width: number, layout: WordCursorLayout | undefined, emit: (addresses: readonly string[]) => string): string;
export declare function wordStreamLoops(fn: FunctionDeclaration, count: number, allowAliases?: boolean, localCursors?: boolean): WordStream[];
export declare function wordStreamSetup({ loop, dst, blocks, cursors }: WordStream, sources: readonly string[], helper: string, statement: (text: string) => Statement, complete?: boolean): WordStreamSetup;
export declare function wordIndexedStreams(fn: FunctionDeclaration, allowLocals?: boolean, allowRange?: boolean, allowByteStride?: boolean, allowSignedZero?: boolean, body?: Statement | null): IndexedWordStream[];
export declare function indexedWordLocals({ call, locals }: IndexedWordStream, reuse?: boolean): ((expr: Expression) => Expression) | undefined;
export declare function resolveWordLocals(value: Expression, locals: Iterable<readonly [string, Expression]>, reuse?: boolean): ((expr: Expression) => Expression) | undefined;
export declare function wordRangeCount(first: string | undefined, end: string): string;
export declare function wordIndexedSpan({ byteStride, blocks, first, type }: IndexedWordStream): {
    count: string;
    displacement: string;
    wrapLimit: undefined;
} | {
    count: string;
    displacement: string;
    wrapLimit: string;
};
export declare function wordIndexedSetup(stream: IndexedWordStream, sources: readonly string[], helper: string, statement: (text: string) => Statement, ordered?: string): WordStreamSetup;
export {};
