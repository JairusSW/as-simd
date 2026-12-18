import { BlockStatement, FunctionDeclaration, Parser, Source } from "assemblyscript/dist/assemblyscript.js";
type Body = FunctionDeclaration & {
    body: BlockStatement;
};
type Match = {
    fn: Body;
    before: number;
    roles: Map<string, string>;
    frameOffset: number;
    headerOffset: number;
    outlined: boolean;
};
export declare function substituteCopyRoles(text: string, roles: Map<string, string>): string;
export declare function matchFlacCopy(parser: Parser, handAlias: boolean): Iterable<{
    source: Source;
    match: Match;
}>;
export {};
