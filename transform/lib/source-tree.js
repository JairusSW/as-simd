import { ASTBuilder, Node, NamedTypeNode, Source, } from "assemblyscript/dist/assemblyscript.js";
export function buildProofText(node) {
    try {
        return ASTBuilder.build(node);
    }
    catch {
        return undefined;
    }
}
export function walk(node, visit, parent = null) {
    visit(node, parent);
    for (const value of Object.values(node)) {
        if (value instanceof Node && !(value instanceof Source))
            walk(value, visit, node);
        else if (Array.isArray(value))
            for (const child of value)
                if (child instanceof Node)
                    walk(child, visit, node);
    }
}
export function simpleType(node, name) {
    return (node instanceof NamedTypeNode &&
        !node.name.next &&
        node.name.identifier.text === name &&
        !node.typeArguments?.length &&
        !node.isNullable);
}
export function genericLaneType(call) {
    const type = call.typeArguments?.[0];
    if (call.typeArguments?.length !== 1 || !(type instanceof NamedTypeNode))
        return;
    const name = type.name.identifier.text;
    if (/^(?:[iu](?:8|16|32|64)|f(?:32|64))$/.test(name) &&
        simpleType(type, name))
        return name;
    return undefined;
}
