import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";

class FunctionDependencies extends ExpressionRewriter {
  readonly functions = new Set<string>();
  readonly globals = new Set<string>();

  protected rewrite(expr: number): number {
    const node = b.getExpressionInfo(expr);
    if (node.id === b.CallId) this.functions.add((node as b.CallInfo).target);
    if (node.id === b.GlobalGetId) this.globals.add((node as b.GlobalGetInfo).name);
    if (node.id === b.GlobalSetId) this.globals.add((node as b.GlobalSetInfo).name);
    return expr;
  }
}

/** Let the final compiler pipeline handle the selected sources' functions. Temporary
 * imports keep their calls opaque during as-simd optimization. */
export function isolateSourceFunctions(module: b.Module, sources: string[], optimize: () => void): void {
  const prefixes = sources.map(source => source + "/");
  const refs = Array.from({ length: module.getNumFunctions() }, (_, i) => module.getFunctionByIndex(i))
    .filter(fn => {
      const info = b.getFunctionInfo(fn);
      return info.body && prefixes.some(prefix => info.name.startsWith(prefix));
    });
  if (!refs.length) return optimize();
  const dependencies = new FunctionDependencies(module);
  const originals = refs.map(fn => {
    dependencies.runFunction(fn);
    const info = b.getFunctionInfo(fn);
    return { ...info, body: module.copyExpression(info.body) };
  });
  const held = new Set(originals.map(fn => fn.name));
  const retained: string[] = [];
  let slot = 0;
  const exportName = () => {
    let name: string;
    do name = "__as_simd_isolated_dependency_" + slot++; while (module.getExport(name));
    retained.push(name);
    return name;
  };

  // A dependency used only inside the isolated functions must remain
  // reachable while their bodies are absent.
  const replaced: typeof originals = [];
  try {
    for (const name of dependencies.functions) {
      if (!held.has(name)) module.addFunctionExport(name, exportName());
    }
    for (const name of dependencies.globals) module.addGlobalExport(name, exportName());
    for (const fn of originals) {
      module.removeFunction(fn.name);
      replaced.push(fn);
      module.addFunctionImport(fn.name, "as-simd-isolated", fn.name, fn.params, fn.results);
    }
    optimize();
  } finally {
    for (const fn of replaced) {
      if (module.getFunction(fn.name)) module.removeFunction(fn.name);
      module.addFunction(fn.name, fn.params, fn.results, fn.vars, fn.body);
    }
    for (const name of retained) module.removeExport(name);
  }
}
