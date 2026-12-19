import { ASTBuilder, ImportStatement, Parser, Source, VariableStatement } from "assemblyscript/dist/assemblyscript.js";

/** The JSON writer's clean-path proof assumes that a backslash is code unit 92. */
export function hasJsonBackslash(parser: Parser, source: Source): boolean {
  for (const node of source.statements) {
    if (!(node instanceof ImportStatement) ||
        !node.declarations?.some(declaration => declaration.name.text === "BACK_SLASH")) continue;
    const imported = parser.sources.find(owner => owner.internalPath === node.internalPath);
    if (imported?.statements.some(statement => statement instanceof VariableStatement &&
        ASTBuilder.build(statement) === "export const BACK_SLASH = 92")) return true;
  }
  return false;
}
