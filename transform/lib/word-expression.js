import { CallExpression, DeclarationStatement, FunctionDeclaration, IntegerLiteralExpression, FloatLiteralExpression, IdentifierExpression, ParameterNode, NamedTypeNode, PropertyAccessExpression, } from "assemblyscript/dist/assemblyscript.js";
import { wordLanes } from "./word-lanes.js";
import { simpleType, walk } from "./source-tree.js";
const operations = new Map([
    ["not", 1],
    ["or", 2],
    ["xor", 2],
    ["and", 2],
    ["andnot", 2],
    ["bitselect", 3],
]);
function combine(op, values) {
    const [a, b, mask] = values;
    switch (op) {
        case "and":
            return a + " & " + b;
        case "or":
            return a + " | " + b;
        case "xor":
            return a + " ^ " + b;
        case "andnot":
            return a + " & ~" + b;
        case "not":
            return "~" + a;
        case "bitselect":
            return "(" + a + " & " + mask + ") | (" + b + " & ~" + mask + ")";
        default:
            throw Error("unexpected word operation " + op);
    }
}
function operation(expr) {
    if (!(expr instanceof CallExpression) || expr.typeArguments?.length)
        return;
    const property = expr.expression;
    if (property instanceof PropertyAccessExpression &&
        property.expression instanceof IdentifierExpression &&
        property.expression.text === "v128")
        return property.property.text;
    return undefined;
}
const genericLanes = new Map([...wordLanes.values()].map((spec) => [spec[0], spec]));
function laneOperation(expr, injected) {
    const member = expr.expression;
    if (!(member instanceof PropertyAccessExpression) ||
        !(member.expression instanceof IdentifierExpression))
        return;
    const ns = member.expression.text;
    if (!injected.includes(ns))
        return;
    if (!expr.typeArguments?.length)
        return wordLanes.get(ns + "." + member.property.text);
    const type = expr.typeArguments[0];
    if (ns !== "v128" ||
        expr.typeArguments.length !== 1 ||
        !(type instanceof NamedTypeNode) ||
        !simpleType(type, type.name.identifier.text))
        return;
    return genericLanes.get(member.property.text + "<" + type.name.identifier.text + ">");
}
export function lowerWordExpressions(source, prefix, injected) {
    const reserved = new Set([
        ...injected,
        "usize",
        "void",
        "i8",
        "u8",
        "i16",
        "u16",
        "i32",
        "u32",
        "i64",
        "u64",
        "f32",
        "f64",
    ]);
    const functions = [];
    let shadowed = false;
    for (const statement of source.statements)
        walk(statement, (node) => {
            if (node instanceof FunctionDeclaration && node.body)
                functions.push(node);
            if ((node instanceof DeclarationStatement ||
                node instanceof ParameterNode) &&
                reserved.has(node.name.text))
                shadowed = true;
            if (node.typeParameters?.some((p) => reserved.has(p.name.text)))
                shadowed = true;
        });
    if (shadowed)
        return [];
    const helpers = new Map();
    const definitions = [];
    for (const fn of functions) {
        const pointers = new Set(fn.signature.parameters
            .filter((p) => simpleType(p.type, "usize"))
            .map((p) => p.name.text));
        if (!pointers.size)
            continue;
        let nested = false;
        walk(fn.body, (n) => {
            if (n instanceof FunctionDeclaration)
                nested = true;
        });
        if (nested)
            continue;
        walk(fn.body, (node) => {
            if (!(node instanceof CallExpression) ||
                operation(node) !== "store" ||
                node.args.length !== 2)
                return;
            const args = [node.args[0]];
            const argTypes = ["usize"];
            const steps = [];
            let budget = 32;
            const match = (expr) => {
                if (--budget < 0 || !(expr instanceof CallExpression))
                    return;
                const op = operation(expr);
                const lane = laneOperation(expr, injected);
                if (!op && !lane)
                    return;
                let low, high;
                if (op === "load" &&
                    (expr.args.length === 1 || expr.args.length === 2)) {
                    const ptr = expr.args[0];
                    if (!(ptr instanceof IdentifierExpression) || !pointers.has(ptr.text))
                        return;
                    low = prefix + ".low(p" + args.length + ")";
                    high = prefix + ".high(p" + args.length + ")";
                    args.push(ptr);
                    argTypes.push("usize");
                    if (expr.args.length === 2) {
                        const offset = expr.args[1];
                        if (!(offset instanceof IntegerLiteralExpression))
                            return;
                        low =
                            prefix +
                                ".lane.load(p" +
                                (args.length - 1) +
                                ", p" +
                                args.length +
                                ")";
                        high = prefix + ".lane.take_hi()";
                        args.push(offset);
                        argTypes.push("usize");
                    }
                }
                else if (lane) {
                    const [method, arity, scalar] = lane;
                    if (arity !== expr.args.length)
                        return;
                    const operands = [];
                    if (scalar) {
                        const literal = expr.args[0];
                        if (!(literal instanceof IntegerLiteralExpression ||
                            literal instanceof FloatLiteralExpression))
                            return;
                        operands.push("p" + args.length);
                        args.push(literal);
                        argTypes.push(scalar);
                    }
                    else {
                        for (const child of expr.args) {
                            const value = match(child);
                            if (!value)
                                return;
                            operands.push(value + "lo", value + "hi");
                        }
                    }
                    low = `${prefix}.lane.${method}(${operands.join(", ")})`;
                    high = prefix + ".lane.take_hi()";
                }
                else {
                    if (!op || operations.get(op) !== expr.args.length)
                        return;
                    const values = [];
                    for (const child of expr.args) {
                        const value = match(child);
                        if (!value)
                            return;
                        values.push(value);
                    }
                    low = combine(op, values.map((v) => v + "lo"));
                    high = combine(op, values.map((v) => v + "hi"));
                }
                const name = "w" + steps.length;
                steps.push(`const ${name}lo = ${low}; const ${name}hi = ${high}; ${prefix}.remember(${name}hi);`);
                return name;
            };
            const result = match(node.args[1]);
            if (!result)
                return;
            const body = [
                ...steps,
                `${prefix}.write(dst, ${result}lo, ${result}hi);`,
            ].join("\n");
            let helper = helpers.get(body);
            if (!helper) {
                helper = prefix + helpers.size;
                helpers.set(body, helper);
                const params = args.map((_, i) => (i ? "p" + i : "dst") + ": " + argTypes[i]);
                definitions.push(`function ${helper}(${params.join(", ")}): void { ${body} }`);
            }
            node.expression = IdentifierExpression.createIdentifierExpression(helper, node.range);
            node.args = args;
        });
    }
    return definitions;
}
