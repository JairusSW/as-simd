import fs from "node:fs";
import binaryen from "assemblyscript/binaryen";
import { SparseCounts } from "../../transform/lib/sparse-counts.js";

const [input, output] = process.argv.slice(2);
const module = binaryen.readBinary(fs.readFileSync(input));
module.setFeatures(binaryen.Features.All);
const pass = new SparseCounts(module);
pass.run();
if (!module.validate()) throw new Error("invalid sparse count module");
fs.writeFileSync(output, module.emitBinary());
console.log(`Rewrote ${pass.replacements} packed-mask counts`);
module.dispose();
