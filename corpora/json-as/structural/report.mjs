import { join } from "node:path";
import { reportDocumentPairs } from "../../document-pairs.mjs";

const [arch, inputDir, results] = process.argv.slice(2);
reportDocumentPairs({
  arch, inputDir, results,
  modes: ["plain", "control", "swar", "escapes", "bits"],
  baselineProfile: "control",
  kernel: "scan",
  modulePath: (engine, profile) => join("build/json-structural", arch, engine, profile + ".wasm"),
  jsName: (engine, profile, input, order) => [engine, input, profile, order].join("-"),
});
