import b from "assemblyscript/binaryen";
import { ExpressionRewriter } from "./visitor.js";
class FunctionDependencies extends ExpressionRewriter {
    functions = new Set();
    globals = new Set();
    rewrite(expr) {
        const node = b.getExpressionInfo(expr);
        if (node.id === b.CallId)
            this.functions.add(node.target);
        if (node.id === b.GlobalGetId)
            this.globals.add(node.name);
        if (node.id === b.GlobalSetId)
            this.globals.add(node.name);
        return expr;
    }
}
export function isolateSourceFunctions(module, sources, optimize) {
    const prefixes = sources.map(source => source + "/");
    const refs = Array.from({ length: module.getNumFunctions() }, (_, i) => module.getFunctionByIndex(i))
        .filter(fn => {
        const info = b.getFunctionInfo(fn);
        return info.body && prefixes.some(prefix => info.name.startsWith(prefix));
    });
    if (!refs.length)
        return optimize();
    const dependencies = new FunctionDependencies(module);
    const originals = refs.map(fn => {
        dependencies.runFunction(fn);
        const info = b.getFunctionInfo(fn);
        return { ...info, body: module.copyExpression(info.body) };
    });
    const held = new Set(originals.map(fn => fn.name));
    const retained = [];
    let slot = 0;
    const exportName = () => {
        let name;
        do
            name = "__as_simd_isolated_dependency_" + slot++;
        while (module.getExport(name));
        retained.push(name);
        return name;
    };
    const replaced = [];
    try {
        for (const name of dependencies.functions) {
            if (!held.has(name))
                module.addFunctionExport(name, exportName());
        }
        for (const name of dependencies.globals)
            module.addGlobalExport(name, exportName());
        for (const fn of originals) {
            module.removeFunction(fn.name);
            replaced.push(fn);
            module.addFunctionImport(fn.name, "as-simd-isolated", fn.name, fn.params, fn.results);
        }
        optimize();
    }
    finally {
        for (const fn of replaced) {
            if (module.getFunction(fn.name))
                module.removeFunction(fn.name);
            module.addFunction(fn.name, fn.params, fn.results, fn.vars, fn.body);
        }
        for (const name of retained)
            module.removeExport(name);
    }
}
