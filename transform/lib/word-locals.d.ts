import { BlockStatement, CallExpression, Expression, Node, Statement, VariableDeclaration } from "assemblyscript/dist/assemblyscript.js";
export type WordLocal = {
    lo: string;
    hi: string;
    declaration: VariableDeclaration;
    scope: Node;
};
export type WordLocals = ReadonlyMap<string, WordLocal>;
export declare function separateShadowedVectors(body: BlockStatement, parameters: ReadonlySet<string>, prefix: string, isVector: (declaration: VariableDeclaration) => boolean, distinguishSiblings: boolean): void;
export declare function lowerWordLocals(body: BlockStatement, locals: Map<string, WordLocal>, prefix: string, statement: (text: string) => Statement, lower: (call: CallExpression, locals: WordLocals, input?: Expression) => void, checkpoint: () => () => void, conditionalWrites: boolean, prepare?: (locals: WordLocals) => (() => void)[]): Iterable<string>;
