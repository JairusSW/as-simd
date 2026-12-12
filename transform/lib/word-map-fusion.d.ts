import { CallExpression, Expression, FunctionDeclaration, Statement } from "assemblyscript/dist/assemblyscript.js";
export type WordMapLoad = {
    argument: number;
    step: number;
    word: string;
};
export type WordMapStore = {
    types: string[];
    steps: string[];
    loads: WordMapLoad[];
    store: string;
    result: string;
    signedSaturation: boolean;
};
export declare function wordMapOffset(expr: Expression | null | undefined, index?: string): boolean;
export declare function fuseWordMaps(fn: FunctionDeclaration, stores: ReadonlyMap<CallExpression, WordMapStore>, prefix: string, definitions: string[], parse: (text: string) => Statement): void;
