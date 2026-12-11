import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

function bodies(file) {
  const wasm = b.readBinary(readFileSync(file));
  try {
    const result = new Map();
    for (let i = 0; i < wasm.getNumExports(); i++) {
      const { kind, name, value } = b.getExportInfo(wasm.getExportByIndex(i));
      if (kind === b.ExternalFunction && !name.startsWith("__"))
        result.set(name, b.emitText(b.getFunctionInfo(wasm.getFunction(value)).body));
    }
    return result;
  } finally {
    wasm.dispose();
  }
}

const [control, candidate] = process.argv.slice(2).map(bodies);
const changed = [...candidate].filter(([name, body]) => body !== control.get(name));
assert.deepEqual(new Set(changed.map(([name]) => name)), new Set(["uriUnreserved", "base64Alphabet"]));
for (const [, body] of changed) assert.match(body, /\(i32.const 2048\)/);
