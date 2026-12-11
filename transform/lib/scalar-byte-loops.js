import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
import { crcFoldingEnabled, foldCrc16 } from "./crc16.js";
import { weightedBytesEnabled, foldWeightedBytes } from "./weighted-sum.js";
import { cleanWordSetting, groupCleanWords } from "./swar-clean-runs.js";
class ScalarByteLoops extends ExpressionRewriter {
    crc = crcFoldingEnabled(false);
    weighted = weightedBytesEnabled();
    clean = cleanWordSetting();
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
export function rewriteScalarByteLoops(module) {
    const pass = new ScalarByteLoops(module);
    if (pass.crc || pass.weighted || pass.clean)
        pass.run();
}
