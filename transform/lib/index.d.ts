import { Transform } from "assemblyscript/dist/transform.js";
import { Parser, Program } from "assemblyscript/dist/assemblyscript.js";
import binaryen from "assemblyscript/binaryen";
export default class AsSimdTransform extends Transform {
    private readonly fieldAccessors;
    private fallbackSources;
    afterParse(parser: Parser): void;
    afterInitialize(program: Program): void;
    afterCompile(module: binaryen.Module): void;
}
