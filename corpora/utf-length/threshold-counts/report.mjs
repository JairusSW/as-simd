import { join } from "node:path";
import { reportDocumentPairs } from "../../document-pairs.mjs";

const [arch, out, inputDir, results = join(out, "results")] = process.argv.slice(2);
reportDocumentPairs({
  arch, inputDir, results,
  modes: ["plain", "control", "hand", "narrow", "mixed", "default"],
  baselineProfile: "control",
  kernel: "utf8_length_from_utf16",
  modulePath: (engine, profile) => join(out, engine, profile + ".wasm"),
  jsName: (...parts) => parts.join("-"),
});
