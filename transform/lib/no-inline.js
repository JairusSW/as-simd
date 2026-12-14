import b from "assemblyscript/binaryen";
export function preserveFunctions(module, names) {
    if (!names.length)
        return;
    const previous = b.getPassArgument("no-inline");
    try {
        for (const name of names) {
            if (!module.getFunction(name))
                continue;
            b.setPassArgument("no-inline", name);
            module.runPasses(["no-inline"]);
        }
    }
    finally {
        b.setPassArgument("no-inline", previous);
    }
}
