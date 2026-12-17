import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
import { type BoxAverageInputs } from "./packed-arithmetic.js";
import { type StencilRoll } from "./stencil-mask.js";
type MaskedRecordSchedule = "factor" | "unfactored";
export declare class RecordEqualityBatches extends ExpressionRewriter {
    private readonly width;
    private readonly masked?;
    rewrites: number;
    constructor(module: b.Module, width: number, masked?: MaskedRecordSchedule | undefined);
    protected rewrite(expr: number): number;
}
export declare class VectorLoopUnroller {
    private readonly module;
    private readonly speedBuild;
    private readonly boxWindow?;
    private readonly reverseBulk;
    private readonly forwardPatterns;
    private readonly repeatCopy;
    private readonly copyWidth?;
    private readonly reversePatterns;
    private readonly equalInputs;
    private readonly equalBitwiseInputs;
    private readonly equalInputSchedule?;
    private readonly tunedTerminalAlias;
    private readonly equalInputHelpers;
    private readonly outlineTail;
    private readonly recordCount?;
    private readonly sparseRecords;
    private readonly mixedRecordRange?;
    private readonly shuffleSampledRecords;
    private readonly deltaCount?;
    private readonly population;
    private readonly populationStores;
    private readonly floatSigns;
    private readonly wideLaneCounts;
    private readonly resultPipeline;
    private readonly resultPipelineFallbacks;
    private readonly orderedMapFallbacks;
    private readonly forwardOverlapFallbacks;
    constructor(module: b.Module, speedBuild?: boolean, boxWindow?: {
        inputs: ReadonlyMap<number, BoxAverageInputs>;
        width: number;
        minimum: number;
    } | undefined);
    rewrite(expr: number, func: number): number;
    rewriteBoxSum(expr: number, func: number): number;
    private isolateDenseContinuation;
    private singleLoopBody;
    private endsWithLoop;
    private outlineOrderedTail;
    private peelBinaryLoop;
    rollStencil(expr: number, func: number, schedule: StencilRoll): number;
    private rewriteLoop;
}
export {};
