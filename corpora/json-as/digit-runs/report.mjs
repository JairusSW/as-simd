import { join } from "node:path";
import { reportDocumentPairs } from "../../document-pairs.mjs";

const [arch, results] = process.argv.slice(2);
const sweep = process.env.AS_SIMD_JSON_DIGIT_RUN_SWEEP === "1";
const pages = process.env.AS_SIMD_JSON_DIGIT_RUN_SWEEP === "pages";
const probes = process.env.AS_SIMD_JSON_DIGIT_RUN_SWEEP === "probes";
const root = probes ? "build/json-digit-page-probes" : pages ? "build/json-digit-pages" :
  sweep ? "build/json-digit-streams" : "build/json-digits";
reportDocumentPairs({
  arch, inputDir: join(root, "input"), results,
  modes: probes ? ["hybrid", "plain", "page-once", "page-pair-once"] :
    pages ? ["hybrid", "plain", "page", "page-pair"] : sweep ? ["hybrid", "control", "plain", "stream", "narrow-run", "hand"]
    : ["control", "plain", "hybrid", "hybrid-mask", "hand"],
  baselineProfile: sweep || pages || probes ? "hybrid" : "control", kernel: "scan",
  modulePath: (engine, profile) => join(root, arch, engine, profile + ".wasm"),
  jsName: (engine, profile, input, order) => [engine, input, profile, order].join("-"),
});
