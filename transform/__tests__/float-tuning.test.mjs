import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Parser } from "assemblyscript/dist/assemblyscript.js";
import { aliasExclusive, provenFloatSource } from "../lib/float-tuning.js";

const aliases = {
  buffers: "AS_SIMD_BF16_ENCODE",
  vector: "AS_SIMD_FLOAT_NAN_MASK",
  mx: "AS_SIMD_MX_FP4_PIPELINE",
};

for (const part of ["buffers", "vector", "mx"]) {
  const text = readFileSync(`assembly/float/${part}.ts`, "utf8");
  const parser = new Parser();
  parser.parseFile(text, `~lib/renamed-float/packed-${part}.ts`, false);
  const owner = provenFloatSource(parser, part);
  assert.ok(owner, `${part} tuning should follow renamed code`);
  assert.ok(aliasExclusive(parser, owner, aliases[part]));

  const documented = new Parser();
  documented.parseFile(
    `${text}\n// A consumer may add documentation.\n`,
    `assembly/float/${part}.ts`,
    false,
  );
  assert.ok(provenFloatSource(documented, part));

  const extended = new Parser();
  extended.parseFile(
    `export function unrelatedProbe(x: i32): i32 { return x + 1; }\n${text}`,
    `~lib/consumer/extended-${part}.ts`,
    false,
  );
  assert.ok(
    provenFloatSource(extended, part),
    `${part} permits an independent helper`,
  );

  for (const [label, helper] of [
    ["shadow", "function load(x: usize): i32 { return 0; }"],
    ["alias", `function unrelatedProbe(): i32 { return ${aliases[part]}; }`],
    ["decorator", "@inline function unrelatedProbe(x: i32): i32 { return x; }"],
  ]) {
    const guarded = new Parser();
    guarded.parseFile(
      `${text}\n${helper}\n`,
      `assembly/float/${part}.ts`,
      false,
    );
    assert.equal(
      provenFloatSource(guarded, part),
      undefined,
      `${part} rejects an added helper with a ${label} hazard`,
    );
  }

  const changed = new Parser();
  changed.parseFile(
    text.replace(/==/g, "!="),
    `assembly/float/${part}.ts`,
    false,
  );
  assert.equal(
    provenFloatSource(changed, part),
    undefined,
    `${part} tuning must reject changed arithmetic at the original path`,
  );
  const changedAndExtended = new Parser();
  changedAndExtended.parseFile(
    `${text.replace(/==/g, "!=")}\nexport function unrelatedProbe(x: i32): i32 { return x; }`,
    `assembly/float/${part}.ts`,
    false,
  );
  assert.equal(
    provenFloatSource(changedAndExtended, part),
    undefined,
    `${part} rejects changed arithmetic even with an independent helper`,
  );

  parser.parseFile(`const ${aliases[part]}: i32 = 0;`, "other.ts", false);
  assert.equal(
    aliasExclusive(parser, owner, aliases[part]),
    false,
    `${part} tuning must not affect another source's identifier`,
  );
}

console.log(
  "Float tuning admits independent helpers, rejects shadowing and changed arithmetic, and scopes global aliases.",
);
