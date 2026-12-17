import { CallExpression, IdentifierExpression } from "assemblyscript/dist/assemblyscript.js";
import { laneValue, summarizeChannels } from "./saturated-bias.js";
import { channelLabelPlan, channelThresholdPlan } from "./saturated-threshold.js";
import { signedDotLiteral } from "./word-halfword-dot.js";
import { wordBiasLiteral } from "./word-saturated-threshold.js";
import { predicateWord } from "./word-multi-stream.js";
export function wordChannelLabel(expr, method, lane, builtin, resolve = value => value) {
    const comparison = /^(eq|ne|gt|ge|lt|le)<([iu])(8|16)>$/.exec(method);
    if (!comparison || expr.args.length !== 2)
        return;
    const relation = comparison[1];
    const equality = relation === "eq" || relation === "ne";
    const bits = Number(comparison[3]);
    const count = 128 / bits;
    const constructor = `i${bits}x${count}`;
    const read = (value) => {
        value = resolve(value);
        const splat = wordBiasLiteral(value, bits, lane);
        if (splat !== undefined)
            return Array(count).fill(splat);
        if (!(value instanceof CallExpression) || value.typeArguments?.length ||
            !(value.expression instanceof IdentifierExpression) || value.expression.text !== constructor ||
            !builtin(constructor) || value.args.length !== count)
            return;
        const values = [];
        for (const arg of value.args) {
            const literal = signedDotLiteral(arg);
            if (literal === undefined || literal !== laneValue(bits, true, literal))
                return;
            values.push(literal);
        }
        return values;
    };
    const right = read(expr.args[1]);
    const labels = right ?? read(expr.args[0]);
    if (!labels)
        return;
    let input = resolve(expr.args[right ? 0 : 1]);
    const stages = [];
    const outer = input instanceof CallExpression && /^(add_sat|sub_sat|min|max)<([iu])(8|16)>$/.exec(lane(input) ?? "");
    if (!outer || outer[3] !== comparison[3] || !equality && outer[2] !== comparison[2])
        return;
    const signed = outer[2] === "i";
    const type = outer[2] + comparison[3];
    const operations = new Map(["add_sat", "sub_sat", "min", "max"].map(op => [`${op}<${type}>`, op]));
    while (input instanceof CallExpression && input.args.length === 2) {
        const op = operations.get(lane(input) ?? "");
        if (!op)
            break;
        const rhs = read(input.args[1]);
        const values = rhs ?? (op === "sub_sat" ? undefined : read(input.args[0]));
        if (!values)
            break;
        stages.push({ op, values: values.map(value => laneValue(bits, signed, value)) });
        input = resolve(input.args[rhs ? 0 : 1]);
    }
    if (!stages.length)
        return;
    const chain = summarizeChannels(bits, signed, stages);
    const bounds = labels.map(label => laneValue(bits, signed, label));
    const plan = equality ? channelLabelPlan(chain, bounds, relation === "eq") :
        channelThresholdPlan(chain, bounds, relation, right === undefined);
    if (!plan || plan.constant)
        return;
    return { bits, input, plan, type: plan.unsigned ? `u${bits}` : type };
}
export function channelLabelWord(match, prefix, word, start) {
    const { bits, plan } = match;
    const pack = (values) => {
        const packed = values.slice(start, start + 64 / bits).reduce((word, lane, i) => word | (BigInt.asUintN(bits, BigInt(lane)) << BigInt(i * bits)), 0n);
        return `u64(0x${packed.toString(16)})`;
    };
    const value = plan.offsets ? `${prefix}.packedWord.add<i${bits}>(${word}, ${pack(plan.offsets)})` : word;
    const test = predicateWord(prefix, plan.relation, match.type, value, pack(plan.bound));
    return plan.correction ? `(${test} ${plan.correction.op === "and" ? "&" : "|"} ${pack(plan.correction.mask)})` : test;
}
