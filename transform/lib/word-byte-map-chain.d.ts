import { Expression, FunctionDeclaration, Statement } from "assemblyscript/dist/assemblyscript.js";
export declare function fuseWordByteMaps(fn: FunctionDeclaration, prefix: string, width: number, foldReplication: boolean, injected: readonly string[], operation: (expr: Expression) => string | undefined, definitions: string[], parse: (text: string) => Statement): void;
