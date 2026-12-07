import { CopyChecksums } from "./copy-checksum.js";
import { weightedBytesEnabled } from "./weighted-sum.js";
import { targetScheduleEnabled } from "./target.js";
import { rewriteScalarByteLoops } from "./scalar-byte-loops.js";
import { FieldAccessors, FieldCopies } from "./field-copy.js";
import { Transform } from "assemblyscript/dist/transform.js";
import binaryen from "assemblyscript/binaryen";
import { hoistLoopConstants } from "./loop-constants.js";
import { VectorOptimizer } from "./optimizer.js";
import { SparseCounts, optimizeSparseFunctions } from "./sparse-counts.js";
import { optimizeSwarExpressions } from "./swar.js";
import { initializeVectorDefaults, injectPortableVectors } from "./v128.js";
import { insertJSONEscapeCopyIntrinsic, insertWideIntrinsicKernels, } from "./wide-intrinsics.js";
const CLEANUP_PASSES = [
    "precompute",
    "optimize-instructions",
    "local-cse",
    "code-folding",
    "dce",
    "vacuum",
];
const EXPOSE_PASSES = [
    "inlining",
    "remove-unused-brs",
    "merge-blocks",
    "simplify-locals",
    "vacuum",
];
function wideIntrinsicsEnabled() {
    return (process.env["WAGO_PLUGINS"] ?? "")
        .toLowerCase()
        .split(/[\s,;]+/)
        .includes("wide");
}
export default class AsSimdTransform extends Transform {
    fieldAccessors = new FieldAccessors();
    fallbackSources = 0;
    afterParse(parser) {
        this.fieldAccessors = new FieldAccessors();
        this.fallbackSources = 0;
        if (process.env["AS_SIMD_AUTO_INJECT"] === "0")
            return;
        const injectV128 = process.env["AS_SIMD_V128_FALLBACK"] !== "0" &&
            !this.program.options.hasFeature(16);
        this.fallbackSources = injectPortableVectors(parser, injectV128, this.baseDir, this.program.options.hasFeature(16) &&
            !this.program.options.hasFeature(32));
    }
    afterInitialize(program) {
        if (this.fallbackSources && process.env["AS_SIMD_V128_FALLBACK"] !== "0" && !program.options.hasFeature(16))
            initializeVectorDefaults(program, this.baseDir, this.fieldAccessors);
    }
    afterCompile(module) {
        if (process.env["AS_SIMD_OPTIMIZE"] === "0")
            return;
        if (this.fieldAccessors.reads.size && this.fieldAccessors.writes.size &&
            process.env["AS_SIMD_FIELD_COPIES"] !== "0" &&
            !(module.getFeatures() & (binaryen.Features.Memory64 | binaryen.Features.MultiMemory)) &&
            module.hasMemory() && !module.getMemoryInfo().shared)
            new FieldCopies(module, this.fieldAccessors).run();
        const useWideIntrinsics = wideIntrinsicsEnabled() &&
            this.fallbackSources === 0 &&
            !!(module.getFeatures() & binaryen.Features.SIMD128);
        let wideKernels = 0;
        if (useWideIntrinsics) {
            wideKernels += insertJSONEscapeCopyIntrinsic(module);
        }
        module.runPasses(EXPOSE_PASSES);
        module.updateMaps();
        if (weightedBytesEnabled() && targetScheduleEnabled(process.env["AS_SIMD_COPY_CHECKSUM"], true) && module.hasMemory() &&
            !module.getMemoryInfo().shared && (module.getFeatures() & binaryen.Features.SIMD128) &&
            !(module.getFeatures() & (binaryen.Features.Memory64 | binaryen.Features.MultiMemory)))
            new CopyChecksums(module).run();
        const vectors = new VectorOptimizer(module);
        if (module.getFeatures() & binaryen.Features.SIMD128)
            vectors.run();
        else
            rewriteScalarByteLoops(module);
        const stats = optimizeSwarExpressions(module);
        module.runPasses(CLEANUP_PASSES);
        vectors.scheduleInlinedLoops();
        if (!(module.getFeatures() & binaryen.Features.SIMD128) && process.env["AS_SIMD_SPARSE_COUNTS"] === "local") {
            const rewrites = optimizeSparseFunctions(module);
            if (process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1")
                console.error(`[as-simd] rewrote ${rewrites} function-local sparse counts`);
        }
        if (!(module.getFeatures() & binaryen.Features.SIMD128) && process.env["AS_SIMD_SPARSE_COUNTS"] === "1") {
            module.optimize();
            const counts = new SparseCounts(module);
            counts.run();
            if (process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1")
                console.error(`[as-simd] rewrote ${counts.replacements} sparse counts`);
        }
        if (useWideIntrinsics) {
            wideKernels += insertJSONEscapeCopyIntrinsic(module);
            for (let i = 0; i < 4; i++)
                module.optimize();
            module.updateMaps();
            wideKernels += insertWideIntrinsicKernels(module);
        }
        if (wideKernels) {
            module.optimize();
            module.updateMaps();
        }
        if (process.env["AS_SIMD_LOOP_CONSTANTS"] !== "0" &&
            module.getFeatures() & binaryen.Features.SIMD128) {
            const count = hoistLoopConstants(module);
            if (process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1")
                console.error(`[as-simd] hoisted vector constants in ${count} functions`);
        }
        if (process.env["AS_SIMD_OPTIMIZE_DEBUG"] === "1") {
            console.error(`[as-simd] auto-injected vectors in ${this.fallbackSources} source(s); ` +
                `visited ${stats.expressions} expressions; fused ${stats.rewrites} SWAR patterns; optimized ${vectors.rewrites} vector expressions and loops; emitted ${wideKernels} wide custom-instruction call(s)`);
        }
    }
}
