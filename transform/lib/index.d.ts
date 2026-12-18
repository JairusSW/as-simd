import { Transform } from "assemblyscript/dist/transform.js";
import { Parser, Program } from "assemblyscript/dist/assemblyscript.js";
import binaryen from "assemblyscript/binaryen";
export default class AsSimdTransform extends Transform {
    private fieldAccessors;
    private fallbackSources;
    private outlinedHelpers;
    private isolatedJsonSources;
    private wordScratchPreset;
    private sampledWordEquality;
    afterParse(parser: Parser): void;
    afterInitialize(program: Program): void;
    afterCompile(module: binaryen.Module): void;
    private optimizeModule;
    private optimizeExpressions;
}
