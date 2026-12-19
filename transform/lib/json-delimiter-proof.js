import { ASTBuilder, ImportStatement, VariableStatement } from "assemblyscript/dist/assemblyscript.js";
export function hasJsonBackslash(parser, source) {
    for (const node of source.statements) {
        if (!(node instanceof ImportStatement) ||
            !node.declarations?.some(declaration => declaration.name.text === "BACK_SLASH"))
            continue;
        const imported = parser.sources.find(owner => owner.internalPath === node.internalPath);
        if (imported?.statements.some(statement => statement instanceof VariableStatement &&
            ASTBuilder.build(statement) === "export const BACK_SLASH = 92"))
            return true;
    }
    return false;
}
