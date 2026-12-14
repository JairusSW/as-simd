import { CallExpression, FunctionDeclaration, Statement } from "assemblyscript/dist/assemblyscript.js";
import { type WordStreamSetup } from "./word-stream-loop.js";
export declare function streamWordUnary(fn: FunctionDeclaration, prefix: string, width: number, vector: (call: CallExpression) => string | undefined, lane: (call: CallExpression) => string | undefined, definitions: string[], statement: (text: string) => Statement): WordStreamSetup[];
