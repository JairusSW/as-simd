import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [dir, arch, engine, reference = dir] = process.argv.slice(2);
const signed = process.env.AS_SIMD_QUANTIZE_PACK_SIGNED === "1";
const profiles = signed ? ["selected", "core-selected", "int-clamp", "control", "core-int-clamp", "core-control"] :
  ["selected", "core-selected", "bits", "relaxed", "control", "core", "core-control"];
const modules = Object.fromEntries(profiles.map(profile => {
  const root = ["bits", "relaxed", "int-clamp", "control"].includes(profile) ? reference : dir;
  return [profile, b.readBinary(readFileSync(`${root}/${profile}.wasm`))];
}));

function body(profile, name) {
  const mod = modules[profile];
  const { value } = b.getExportInfo(mod.getExport(name));
  const { body, vars } = b.getFunctionInfo(mod.getFunction(value));
  return { instructions: b.emitText(body), vars };
}

const wago = arch === "x64" && engine === "wago";
const v8 = arch === "x64" && engine === "v8";
const kernels = signed ? ["signedImageBytes", "audioPCM8", "audioPCM16"] : ["imageBytes", "normalizedBytes", "depthU16"];
for (const name of kernels) {
  const bytes = name !== kernels[2];
  const measured = bytes && wago ? signed ? "int-clamp" : "bits" : bytes && v8 && !signed ? "relaxed" : "control";
  assert.deepEqual(body("selected", name), body(measured, name), `${arch}/${engine}: ${name}`);
  const core = bytes && wago ? signed ? "core-int-clamp" : "core" : "core-control";
  assert.deepEqual(body("core-selected", name), body(core, name), `${arch}/${engine} core: ${name}`);
}
for (const module of Object.values(modules)) module.dispose();
