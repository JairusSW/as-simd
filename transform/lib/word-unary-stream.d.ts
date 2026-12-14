import { CallExpression, FunctionDeclaration, Statement } from "assemblyscript/dist/assemblyscript.js";
import { type WordStreamSetup } from "./word-stream-loop.js";
export declare function streamWordUnary(fn: FunctionDeclaration, prefix: string, wordWidth: number, floatWidth: number, pairFloatMemory: boolean, vector: (call: CallExpression) => string | undefined, lane: (call: CallExpression) => string | undefined, definitions: string[], statement: (text: string) => Statement): WordStreamSetup[];
