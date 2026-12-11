import { join } from "node:path";
import { reportDocumentPairs } from "../../document-pairs.mjs";

const [arch, inputDir, results] = process.argv.slice(2);
const root = "build/utf-length-groups";
const auto = process.env.UTF_LENGTH_SWEEP === "auto";
const baselineProfile = auto ? "installed-control" : "control";
const modes = process.env.UTF_LENGTH_SWEEP === "seams"
  ? ["plain", "control", "hand5", "hand6"]
  : auto ? ["plain", baselineProfile, "hand6", "auto", "swar"] :
    ["plain", "control", "hand1", "hand2", "hand3", "hand4"];
reportDocumentPairs({
  arch, inputDir, results, modes, baselineProfile, kernel: "utf8_length_from_utf16",
  modulePath: (engine, profile) => join(
    [baselineProfile, "auto", "swar"].includes(profile) ? join(root, arch, engine) : root,
    profile + ".wasm",
  ),
  jsName: (engine, profile, input, order) => [engine, profile, input, order].join("-"),
});
