import { CallExpression, DeclarationStatement, Source } from "assemblyscript/dist/assemblyscript.js";
export declare function globalWordSplats(source: Source, lane: (call: CallExpression) => string | undefined): Map<string, {
    declaration: DeclarationStatement;
    width: number;
    value: number;
}>;
