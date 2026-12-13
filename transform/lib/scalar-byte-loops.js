import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
import { crcFoldingEnabled, foldCrc16 } from "./crc16.js";
import { weightedBytesEnabled, foldWeightedBytes } from "./weighted-sum.js";
import { cleanWordSetting, groupCleanWords } from "./swar-clean-runs.js";
class ScalarByteLoops extends ExpressionRewriter {
    crc;
    weighted = weightedBytesEnabled();
    clean = cleanWordSetting();
    constructor(module, speedBuild) {
        super(module);
        this.crc = crcFoldingEnabled(false, speedBuild);
    }
    rewrite(expr) {
        if (b.getExpressionId(expr) !== b.LoopId)
            return expr;
        if (this.clean) {
            const grouped = groupCleanWords(this.module, this.currentFunction, expr, this.clean);
            if (grouped !== expr)
                return grouped;
        }
        const next = this.crc
            ? foldCrc16(this.module, this.currentFunction, expr)
            : expr;
        return next === expr && this.weighted
            ? foldWeightedBytes(this.module, this.currentFunction, expr)
            : next;
    }
}
export function rewriteScalarByteLoops(module, speedBuild) {
    const pass = new ScalarByteLoops(module, speedBuild);
    if (pass.crc || pass.weighted || pass.clean)
        pass.run();
}
