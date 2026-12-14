import { BlockStatement, CallExpression } from "assemblyscript/dist/assemblyscript.js";
import type { WordLocals } from "./word-locals.js";
export declare function foldWordHorizontalSums(body: BlockStatement, locals: WordLocals, prefix: string, injected: readonly string[], lane: (call: CallExpression) => string | undefined): (() => void)[];
