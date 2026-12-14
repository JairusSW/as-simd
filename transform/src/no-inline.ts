import b from "assemblyscript/binaryen";

/** Keep the selected calls intact through Binaryen cleanup and final emission. */
export function preserveFunctions(module: b.Module, names: readonly string[]): void {
  if (!names.length) return;
  const previous = b.getPassArgument("no-inline");
  try {
    for (const name of names) {
      if (!module.getFunction(name)) continue;
      b.setPassArgument("no-inline", name);
      module.runPasses(["no-inline"]);
    }
  } finally {
    b.setPassArgument("no-inline", previous);
  }
}
