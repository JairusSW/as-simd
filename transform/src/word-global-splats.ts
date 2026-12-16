import {
  CallExpression, CommonFlags, DeclarationStatement, DecoratorKind, ParameterNode, Source, VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { simpleType, walk } from "./source-tree.js";
import { wordBiasLiteral } from "./word-saturated-threshold.js";

export function globalWordSplats(source: Source, lane: (call: CallExpression) => string | undefined) {
  const splats = new Map<string, { declaration: DeclarationStatement; width: number; value: number }>();
  for (const stmt of source.statements) {
    // A read from another module initializer can precede an eager declaration.
    if (!(stmt instanceof VariableStatement) || stmt.decorators?.length !== 1 ||
        stmt.decorators[0].decoratorKind !== DecoratorKind.Lazy || stmt.decorators[0].args?.length) continue;
    for (const decl of stmt.declarations) {
      if (!(decl.flags & CommonFlags.Const) || (decl.flags & (CommonFlags.Export | CommonFlags.Declare)) ||
          decl.decorators?.some(d => d.decoratorKind !== DecoratorKind.Lazy) ||
          (decl.type && !simpleType(decl.type, "v128")) || !(decl.initializer instanceof CallExpression)) continue;
      const splat = /^splat<[iu](8|16|32)>$/.exec(lane(decl.initializer) ?? "");
      if (!splat) continue;
      const width = Number(splat[1]);
      // Only remove a lazy initializer when its value can be computed without effects.
      const value = wordBiasLiteral(decl.initializer, width, lane);
      if (value !== undefined) splats.set(decl.name.text, { declaration: decl, width, value });
    }
  }
  if (splats.size) for (const stmt of source.statements) walk(stmt, node => {
    if (!(node instanceof DeclarationStatement || node instanceof ParameterNode)) return;
    const found = splats.get(node.name.text);
    if (found && found.declaration !== node) splats.delete(node.name.text);
  });
  return splats;
}
