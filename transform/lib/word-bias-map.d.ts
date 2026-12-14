import { CallExpression, FunctionDeclaration, Statement } from "assemblyscript/dist/assemblyscript.js";
import { type WordBiasMeterMode } from "./word-bias-meter.js";
export declare function fuseWordBiasMaps(fn: FunctionDeclaration, prefix: string, definitions: string[], parse: (text: string) => Statement, method: (call: CallExpression) => string | undefined, width: number, meters?: WordBiasMeterMode): void;
