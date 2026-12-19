import { createHash } from "node:crypto";
import { ASTBuilder, FunctionDeclaration, ImportStatement, Parser, Source } from "assemblyscript/dist/assemblyscript.js";

const dependencies = new Map([
  ["./util", "543f353ac67ef57b2544d8c319857e9909b44932e3c9bfc4b115b6279d647ea4"],
  ["../common/const", "bd9e87a7b1bba20591d8214848f70d89bcff50c81dfaf5e83dbc2b85f972106c"],
]);

function matches(source: Source | undefined, digest: string): boolean {
  if (!source) return false;
  try {
    return createHash("sha256").update(ASTBuilder.build(source)).digest("hex") === digest;
  } catch {
    // A filename collision can contain an AST that AssemblyScript's builder
    // cannot serialize. Treat it as an unproven source and leave it alone.
    return false;
  }
}

export function* matchingChainSafeSources(parser: Parser, file: string | undefined, digest: string,
  requiredFunction?: string): Iterable<Source> {
  const paths = new Map(parser.sources.map(source => [source.internalPath, source]));
  for (const source of parser.sources) {
    if (file && !source.internalPath.endsWith("/" + file)) continue;
    if (requiredFunction && !source.statements.some(node =>
        node instanceof FunctionDeclaration && node.name.text === requiredFunction)) continue;
    if (!matches(source, digest)) continue;
    const imports = source.statements.filter(node => node instanceof ImportStatement);
    if ([...dependencies].every(([path, digest]) => {
      const statement = imports.find(node => node.path.value === path);
      return statement !== undefined && matches(paths.get(statement.internalPath), digest);
    })) yield source;
  }
}
