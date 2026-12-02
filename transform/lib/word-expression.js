import { CallExpression, DeclarationStatement, FunctionDeclaration, IdentifierExpression, ParameterNode, PropertyAccessExpression, } from "assemblyscript/dist/assemblyscript.js";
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
export function lowerWordExpressions(source, prefix) {
    const functions = [];
    let shadowed = false;
    for (const statement of source.statements)
        walk(statement, (node) => {
            if (node instanceof FunctionDeclaration && node.body)
                functions.push(node);
            if ((node instanceof DeclarationStatement ||
                node instanceof ParameterNode) &&
                ["v128", "usize", "void"].includes(node.name.text))
                shadowed = true;
            if (node.typeParameters?.some((p) => p.name.text === "v128" || p.name.text === "usize"))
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
            const steps = [];
            let budget = 32;
            const match = (expr) => {
                if (--budget < 0 || !(expr instanceof CallExpression))
                    return;
                const op = operation(expr);
                if (!op)
                    return;
                let low, high;
                if (op === "load" && expr.args.length === 1) {
                    const ptr = expr.args[0];
                    if (!(ptr instanceof IdentifierExpression) || !pointers.has(ptr.text))
                        return;
                    low = prefix + ".low(p" + args.length + ")";
                    high = prefix + ".high(p" + args.length + ")";
                    args.push(ptr);
                }
                else {
                    if (operations.get(op) !== expr.args.length)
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
                const params = args.map((_, i) => (i ? "p" + i : "dst") + ": usize");
                definitions.push(`function ${helper}(${params.join(", ")}): void { ${body} }`);
            }
            node.expression = IdentifierExpression.createIdentifierExpression(helper, node.range);
            node.args = args;
        });
    }
    return definitions;
}
