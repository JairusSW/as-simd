import { CallExpression, FunctionDeclaration, Statement, WhileStatement } from "assemblyscript/dist/assemblyscript.js";
export type WordWindow = {
    source: string;
    lane: string;
    laneBytes: number;
    max: boolean;
    start: number;
    taps: number;
};
export declare function streamWordWindows(fn: FunctionDeclaration, prefix: string, borrow: string | undefined, match: (call: CallExpression) => WordWindow | undefined, definitions: string[], statement: (text: string) => Statement): {
    loop: WhileStatement;
    setup: Statement;
}[];
