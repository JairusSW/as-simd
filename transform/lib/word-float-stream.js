import { CallExpression, FloatLiteralExpression, IdentifierExpression, IntegerLiteralExpression, ParenthesizedExpression, PropertyAccessExpression, UnaryPrefixExpression, } from "assemblyscript/dist/assemblyscript.js";
import { floatBinaryOperators, floatOperation } from "./float-words.js";
import { wordStreamName } from "./word-stream-loop.js";
export function floatLiteralValue(literal) {
    const negative = literal instanceof UnaryPrefixExpression && literal.operator === 82;
    const magnitude = negative ? literal.operand : literal;
    if (!(magnitude instanceof FloatLiteralExpression) && !(magnitude instanceof IntegerLiteralExpression))
        return;
    const value = magnitude instanceof FloatLiteralExpression ? magnitude.value : i64_to_f64(magnitude.value);
    if (!Number.isFinite(value) || magnitude instanceof IntegerLiteralExpression &&
        (!Number.isSafeInteger(value) || value > 0x7fffffff))
        return;
    return negative ? -value : value;
}
export function floatStreamLiteral(literal, type) {
    const number = floatLiteralValue(literal);
    if (number === undefined)
        return;
    return `${type}(${Object.is(number, -0) ? "-0.0" : number})`;
}
const pseudoOp = /^(pmin|pmax)<(f32|f64)>$/;
export function floatStreamMap(expr, prefix, vector, lane, resolveHelper, pointer = wordStreamName, resolve = (expr) => expr) {
    const sources = [];
    const steps = [];
    const operations = [];
    let type;
    let budget = 32;
    function read(value, bindings, locals) {
        if (--budget < 0)
            return;
        if (!bindings)
            value = resolve(value);
        if (value instanceof IdentifierExpression)
            return bindings?.get(value.text);
        if (value instanceof ParenthesizedExpression)
            return read(value.expression, bindings, locals);
        if (!(value instanceof CallExpression))
            return;
        if (!bindings && vector(value) === "load" && !value.typeArguments?.length && value.args.length === 1) {
            const source = pointer(value.args[0]);
            if (!source)
                return;
            const existing = sources.indexOf(source);
            const index = existing >= 0 ? existing : sources.push(source) - 1;
            return inputs => inputs[index];
        }
        const helper = bindings ? undefined : resolveHelper(value);
        if (helper?.returnType === "v128") {
            const args = value.args.map(arg => read(arg));
            if (args.some(arg => !arg))
                return;
            const values = new Map(helper.params.map((param, i) => [param, args[i]]));
            const names = new Set([...helper.params, ...helper.writes.map(write => write.name)]);
            for (const { name, value } of helper.writes) {
                const result = read(value, values, names);
                if (!result)
                    return;
                values.set(name, result);
            }
            return read(helper.result, values, names);
        }
        const target = value.expression;
        if (target instanceof PropertyAccessExpression && target.expression instanceof IdentifierExpression &&
            locals?.has(target.expression.text))
            return;
        const method = lane(value) ?? "";
        const pseudo = pseudoOp.exec(method);
        const operation = floatOperation(method) ?? (pseudo && { type: pseudo[2], name: pseudo[1] });
        if (!operation || type && type !== operation.type)
            return;
        type = operation.type;
        const { name } = operation;
        const operator = floatBinaryOperators.get(name);
        const binary = operator || name === "min" || name === "max" || pseudo;
        if (value.args.length !== (binary ? 2 : 1))
            return;
        if (name === "splat") {
            const constant = floatStreamLiteral(value.args[0], type);
            return constant === undefined ? undefined : () => constant;
        }
        const args = value.args.map(arg => read(arg, bindings, locals));
        if (args.some(arg => !arg))
            return;
        const index = steps.length;
        const laneType = type;
        operations.push(name);
        steps.push((inputs, temp) => {
            const [a, b] = args.map(arg => arg(inputs, temp));
            if (operator)
                return `${a} ${operator} ${b}`;
            if (name === "neg")
                return `-${a}`;
            return `${prefix}.FloatOps.${name}Lane<${laneType}>(${b === undefined ? a : `${a}, ${b}`})`;
        });
        return (_, temp) => `${temp}Op${index}`;
    }
    const result = read(expr);
    if (!result || !type || sources.length !== 2)
        return;
    return { type, sources, operations, emit(inputs, name, statements) {
            steps.forEach((step, i) => statements.push(`const ${name}Op${i} = ${step(inputs, name)};`));
            return result(inputs, name);
        } };
}
