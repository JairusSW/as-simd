import { join } from "node:path";
import { reportDocumentPairs } from "../../document-pairs.mjs";

const [arch, inputDir, results] = process.argv.slice(2);
const root = "build/utf-length-groups";
const auto = process.env.UTF_LENGTH_SWEEP === "auto";
const outlined = process.env.UTF_LENGTH_SWEEP === "outlined";
const defaults = process.env.UTF_LENGTH_SWEEP === "defaults";
const baselineProfile = auto ? "installed-control" : defaults ? "previous" : "control";
const modes = process.env.UTF_LENGTH_SWEEP === "seams"
  ? ["plain", "control", "hand5", "hand6"]
  : defaults ? ["plain", "previous", "default"]
  : outlined ? ["plain", baselineProfile, "resume", "outlined", "outlined-ascii"]
  : auto ? ["plain", baselineProfile, "hand6", "auto", "swar"] :
    ["plain", "control", "hand1", "hand2", "hand3", "hand4"];
reportDocumentPairs({
  arch, inputDir, results, modes, baselineProfile, kernel: "utf8_length_from_utf16",
  bufferPhase: defaults ? Number(process.env.AS_SIMD_BUFFER_PHASE ?? "0") :
    outlined ? Number(process.env.AS_SIMD_BUFFER_PHASE) : undefined,
  modulePath: (engine, profile) => join(
    (defaults || [baselineProfile, "auto", "swar", "resume", "outlined", "outlined-ascii"].includes(profile)) ? join(root, arch, engine) : root,
    profile + ".wasm",
  ),
  jsName: (engine, profile, input, order) => [engine, profile, input, order].join("-"),
});
