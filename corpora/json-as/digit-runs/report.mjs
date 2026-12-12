import { join } from "node:path";
import { reportDocumentPairs } from "../../document-pairs.mjs";

const [arch, results] = process.argv.slice(2);
const root = "build/json-digits";
reportDocumentPairs({
  arch, inputDir: join(root, "input"), results,
  modes: ["control", "plain", "hybrid", "hybrid-mask", "hand"],
  baselineProfile: "control", kernel: "scan",
  modulePath: (engine, profile) => join(root, arch, engine, profile + ".wasm"),
  jsName: (engine, profile, input, order) => [engine, input, profile, order].join("-"),
});
