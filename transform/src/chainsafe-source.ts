import { createHash } from "node:crypto";
import { ASTBuilder, ImportStatement, Parser, Source } from "assemblyscript/dist/assemblyscript.js";

const dependencies = new Map([
  ["./util", "543f353ac67ef57b2544d8c319857e9909b44932e3c9bfc4b115b6279d647ea4"],
  ["../common/const", "bd9e87a7b1bba20591d8214848f70d89bcff50c81dfaf5e83dbc2b85f972106c"],
]);

function matches(source: Source | undefined, digest: string): boolean {
  return !!source && createHash("sha256").update(ASTBuilder.build(source)).digest("hex") === digest;
}

export function* matchingChainSafeSources(parser: Parser, file: string, digest: string): Iterable<Source> {
  const paths = new Map(parser.sources.map(source => [source.internalPath, source]));
  for (const source of parser.sources) {
    if (!source.internalPath.endsWith("/" + file) || !matches(source, digest)) continue;
    const imports = source.statements.filter(node => node instanceof ImportStatement);
    if ([...dependencies].every(([path, digest]) => {
      const statement = imports.find(node => node.path.value === path);
      return statement !== undefined && matches(paths.get(statement.internalPath), digest);
    })) yield source;
  }
}
