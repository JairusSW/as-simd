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

  parser.parseFile(`const ${aliases[part]}: i32 = 0;`, "other.ts", false);
  assert.equal(
    aliasExclusive(parser, owner, aliases[part]),
    false,
    `${part} tuning must not affect another source's identifier`,
  );
}

console.log(
  "Float tuning follows verified source content and scopes global aliases.",
);
