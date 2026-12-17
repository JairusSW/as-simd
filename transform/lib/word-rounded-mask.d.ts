import { CallExpression, FunctionDeclaration, Statement } from "assemblyscript/dist/assemblyscript.js";
import { type WordStreamSetup } from "./word-stream-loop.js";
export declare function streamWordRoundedMasks(fn: FunctionDeclaration, prefix: string, operation: (call: CallExpression) => string | undefined, definitions: string[], parse: (text: string) => Statement): WordStreamSetup[];
