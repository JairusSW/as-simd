import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import b from "assemblyscript/binaryen";

const [before, after, pinnedManifest] = process.argv.slice(2);
assert.ok(before && after, "usage: compare-builds.mjs BEFORE AFTER [ARCHIVED_MANIFEST]");
const manifest = dir => JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
const baseline = manifest(before);
const current = manifest(after);
const pinned = pinnedManifest && JSON.parse(readFileSync(pinnedManifest, "utf8"));
assert.equal(baseline.arch, current.arch);
assert.equal(baseline.asc, current.asc);
if (pinned) {
  assert.equal(pinned.arch, baseline.arch);
  assert.equal(pinned.asc, baseline.asc);
  assert.deepEqual(pinned.sha256, baseline.sha256);
}
assert.deepEqual(Object.keys(baseline.sha256).sort(), Object.keys(current.sha256).sort());

function checkedModule(dir, profile, sha256) {
  const wasm = readFileSync(join(dir, `${profile}.wasm`));
  assert.equal(createHash("sha256").update(wasm).digest("hex"), sha256, `${dir}/${profile}.wasm`);
  return wasm;
}

function exportedBodies(wasm) {
  const module = b.readBinary(wasm);
  try {
    const bodies = new Map();
    for (let i = 0; i < module.getNumExports(); ++i) {
      const { name, kind, value } = b.getExportInfo(module.getExportByIndex(i));
      if (kind === b.ExternalFunction && !name.startsWith("__"))
        bodies.set(name, b.emitText(b.getFunctionInfo(module.getFunction(value)).body));
    }
    return bodies;
  } finally {
    module.dispose();
  }
}

const profiles = {};
for (const [profile, sha256] of Object.entries(current.sha256)) {
  const oldSha256 = baseline.sha256[profile];
  const oldModule = checkedModule(before, profile, oldSha256);
  const newModule = checkedModule(after, profile, sha256);
  const identical = sha256 === oldSha256;
  const changedExportBodies = [];
  if (!identical) {
    const oldBodies = exportedBodies(oldModule);
    const newBodies = exportedBodies(newModule);
    assert.deepEqual([...oldBodies.keys()].sort(), [...newBodies.keys()].sort(), profile);
    for (const [name, body] of newBodies) if (oldBodies.get(name) !== body) changedExportBodies.push(name);
  }
  profiles[profile] = { sha256, identical, changedExportBodies };
}
console.log(JSON.stringify({
  arch: current.arch, asc: current.asc, baselineCommit: pinned ? pinned.commit : baseline.commit,
  commit: current.commit, profiles,
}, null, 2));
