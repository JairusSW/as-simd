import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const out = process.env.AS_SIMD_COHORT_DIR ?? "build/unary-pipeline/arm64";
const [suite = "sweep"] = process.argv.slice(2);
assert.ok(["sweep", "selected", "peeled", "shifted", "shifted-selected", "shifted-binary", "shifted-binary-selected",
  "shifted-binary-late", "shifted-binary-peeled", "shifted-binary-peel-selected",
  "shifted-binary-peeled-js", "shifted-binary-peel-js-selected", "shifted-binary-peeled-store", "shifted-binary-store-shuffle",
  "parity-stream", "parity-stream-selected",
  "result-pipeline", "disjoint-tiles", "alias-layout", "alias-dense"].includes(suite));
const binaryPeelSelected = suite === "shifted-binary-peel-selected";
const jsPeel = suite === "shifted-binary-peeled-js";
const storePeel = suite === "shifted-binary-peeled-store";
const storeShuffle = suite === "shifted-binary-store-shuffle";
const paritySelected = suite === "parity-stream-selected";
const parityStream = suite.startsWith("parity-stream");
const resultPipeline = suite === "result-pipeline";
const aliasLayout = suite === "alias-layout";
const aliasDense = suite === "alias-dense";
const disjointTiles = suite === "disjoint-tiles";
const useDefaults = resultPipeline || aliasLayout || aliasDense || disjointTiles;
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
const run = (command, args, settings = {}) => execFileSync(command, args, {
  env: { ...env, ...settings }, stdio: "inherit",
});
run(process.execPath, ["corpora/cohort/build.mjs", "arm64"], {
  AS_SIMD_COHORT_DIR: out,
  ...(aliasLayout || aliasDense ? { AS_SIMD_COHORT_WAGO_EQUAL_INPUTS: "0" } : {}),
  ...(useDefaults || parityStream || binaryPeelSelected || ["shifted-selected", "shifted-binary", "shifted-binary-selected", "shifted-binary-late",
    "shifted-binary-peeled"].includes(suite)
    ? {} : { AS_SIMD_UNARY_SHIFTED_STREAM: "0" }),
  ...(useDefaults || parityStream || binaryPeelSelected || ["shifted-binary-selected", "shifted-binary-peeled"].includes(suite)
    ? {} : { AS_SIMD_BINARY_SHIFTED_STREAM: "0" }),
  ...(useDefaults || parityStream || binaryPeelSelected ? {} : { AS_SIMD_BINARY_PEEL: "0" }),
  ...(useDefaults || paritySelected ? {} : { AS_SIMD_TERNARY_PARITY_STREAM: "0" }),
});
const manifestPath = `${out}/manifest.json`;
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const expected = new Set(["pcmMagnitude", "lumaBrightness", "thresholdImage", "vectorGain", "vectorBias", "complexConjugate"]);
const schedules = ["end4", "pipe4", "pipe8"];

function bodies(bytes) {
  const wasm = b.readBinary(bytes);
  try {
    const result = new Map();
    for (let i = 0; i < wasm.getNumExports(); ++i) {
      const { name, kind, value } = b.getExportInfo(wasm.getExportByIndex(i));
      if (kind === b.ExternalFunction && !name.startsWith("__"))
        result.set(name, b.emitText(b.getFunctionInfo(wasm.getFunction(value)).body));
    }
    return result;
  } finally {
    wasm.dispose();
  }
}

function variant(engine, schedule, name = `${schedule}-${engine}`, extra = {}) {
  const file = `${out}/${name}.wasm`;
  const settings = Object.fromEntries(Object.entries({
    AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: engine, AS_SIMD_UNARY_STREAM_SCHEDULE: schedule,
    AS_SIMD_UNARY_SHIFTED_STREAM: "0", AS_SIMD_BINARY_SHIFTED_STREAM: "0", AS_SIMD_BINARY_PEEL: "0",
    AS_SIMD_TERNARY_PARITY_STREAM: "0", ...extra,
  }).filter(([, value]) => value !== undefined));
  run("node_modules/.bin/asc", ["corpora/applications/index.ts", "--config", "none", "--enable", "simd",
    "-O3", "--exportRuntime", "--transform", "./transform", "-o", file,
    ...(resultPipeline || disjointTiles || parityStream || aliasDense || suite.startsWith("shifted") &&
        (suite.endsWith("selected") || suite.endsWith("late") || suite.endsWith("peeled") || jsPeel || storePeel || storeShuffle)
      ? ["-t", `${out}/${name}.wat`] : [])], settings);
  manifest.sha256[name] = createHash("sha256").update(readFileSync(file)).digest("hex");
  return file;
}

function verify(control, candidates, changed = expected) {
  const before = bodies(readFileSync(control));
  for (const file of candidates) {
    const after = bodies(readFileSync(file));
    assert.deepEqual(new Set(after.keys()), new Set(before.keys()));
    assert.deepEqual(new Set([...after].filter(([kernel, body]) => before.get(kernel) !== body)
      .map(([kernel]) => kernel)), changed, file);
  }
  run(process.execPath, ["corpora/check.mjs", `${out}/plain.wasm`, ...candidates]);
  run(process.execPath, ["corpora/stream-order/traps.mjs", "--large-groups", `${out}/plain.wasm`, ...candidates]);
}

function normalizeLocals(loop) {
  const locals = new Map();
  return loop.replace(/(\blocal\.(?:get|set|tee) )\$?\d+/g, (match, op) => {
    const key = match.slice(op.length);
    if (!locals.has(key)) locals.set(key, locals.size);
    return op + locals.get(key);
  });
}

function shiftedLoop(functions, name, index = 0) {
  const body = functions.find(text => text.split(" ", 1)[0].endsWith(`/buffers/${name}`));
  assert.ok(body, name);
  const loop = [...body.matchAll(/^( +)loop (\$[^\n]+-shifted-windows)\n([\s\S]*?)^\1end$/gm)][index];
  assert.ok(loop, `${name} loop ${index}`);
  return normalizeLocals(loop[3].replaceAll(loop[2], "$shifted"));
}

function peeledInterior(functions, name) {
  const body = functions.find(text => text.split(" ", 1)[0].endsWith(`/buffers/${name}`));
  const loop = /^( +)loop \$[^\n]*-binary-peel-interior\n([\s\S]*?)^\1end$/m.exec(body)?.[2];
  assert.ok(loop, name);
  assert.doesNotMatch(loop, /i8x16\.shuffle/);
  return normalizeLocals(loop);
}

const wat = file => readFileSync(file.replace(/\.wasm$/, ".wat"), "utf8").split(/^ \(func /m);
const wagoControl = useDefaults || suite.startsWith("shifted") || parityStream ? undefined : variant("wago", "0", "unary-control-wago");
if (aliasLayout || aliasDense) {
  const modes = aliasDense ? ["terminal", "isolate"] : ["layout"];
  const candidates = modes.map(mode => variant("wago", undefined, `alias-${mode}-wago`, {
    AS_SIMD_UNARY_SHIFTED_STREAM: undefined, AS_SIMD_BINARY_SHIFTED_STREAM: undefined,
    AS_SIMD_BINARY_PEEL: undefined, AS_SIMD_TERNARY_PARITY_STREAM: undefined,
    AS_SIMD_BULK_EQUAL_INPUTS: "1", AS_SIMD_NATIVE_ALIAS_SCHEDULE: mode,
  }));
  const affected = ["pcmResidual", "lumaBlend", "bitmapDifference"];
  verify(`${out}/wago.wasm`, candidates, new Set(affected));
  if (aliasDense) {
    const selected = variant("wago", undefined, "alias-default-wago", {
      AS_SIMD_UNARY_SHIFTED_STREAM: undefined, AS_SIMD_BINARY_SHIFTED_STREAM: undefined,
      AS_SIMD_BINARY_PEEL: undefined, AS_SIMD_TERNARY_PARITY_STREAM: undefined,
    });
    assert.deepEqual(readFileSync(selected), readFileSync(candidates[0]));
    const functions = wat(candidates[1]);
    const before = bodies(readFileSync(`${out}/wago.wasm`));
    const vectorOperations = /\b(?:v128|i8x16|i16x8|i32x4|i64x2)\.[a-z0-9_]+/g;
    const named = b.parseText(readFileSync(candidates[1].replace(/\.wasm$/, ".wat"), "utf8"));
    try {
      for (const name of affected) {
        const exported = functions.find(text => text.split(" ", 1)[0].endsWith(`/buffers/${name}`));
        const dense = named.getFunction(`corpora/applications/buffers/${name}.as-simd-dense`);
        assert.ok(exported, name);
        assert.ok(dense, name);
        assert.match(exported, /\breturn\b/);
        assert.match(exported, /call \$[^\n]+\.as-simd-dense/);
        assert.doesNotMatch(exported, /\bv128\.(?:load|store)\b/);
        const body = b.emitText(b.getFunctionInfo(dense).body);
        assert.deepEqual(body.match(vectorOperations), before.get(name).match(vectorOperations), name);
      }
    } finally {
      named.dispose();
    }
  }
} else if (disjointTiles) {
  const paired = new Set(["pcmMix", "pcmResidual", "lumaBlend", "bitmapDifference"]);
  for (const engine of ["v8", "jsc", "wago"]) {
    const candidates = ["forward4", "reverse4", "forward8", "reverse8"].map(mode =>
      variant(engine, undefined, `tiles-${mode}-${engine}`, {
        AS_SIMD_UNARY_SHIFTED_STREAM: undefined, AS_SIMD_BINARY_SHIFTED_STREAM: undefined,
        AS_SIMD_BINARY_PEEL: undefined, AS_SIMD_TERNARY_PARITY_STREAM: undefined,
        AS_SIMD_DISJOINT_TILES: mode,
      }));
    verify(`${out}/${engine}.wasm`, candidates, paired);
    for (const file of candidates) for (const name of paired) {
      const body = wat(file).find(text => text.split(" ", 1)[0].endsWith(`/buffers/${name}`));
      assert.match(body, /loop \$[^\n]*-disjoint-tiles/);
    }
  }
} else if (resultPipeline) {
  const expected = new Set(["pcmMix", "pcmResidual", "lumaBlend", "bitmapDifference"]);
  const settings = {
    AS_SIMD_UNARY_SHIFTED_STREAM: undefined, AS_SIMD_BINARY_SHIFTED_STREAM: undefined,
    AS_SIMD_BINARY_PEEL: undefined, AS_SIMD_TERNARY_PARITY_STREAM: undefined,
  };
  for (const engine of ["v8", "jsc", "wago"]) {
    const candidates = ["loads4", "4", "8"].map(mode => variant(engine, undefined, `result-${mode}-${engine}`, {
      ...settings, AS_SIMD_BINARY_RESULT_PIPELINE: mode,
    }));
    verify(`${out}/${engine}.wasm`, candidates, expected);
    for (const candidate of candidates) {
      const functions = wat(candidate);
      for (const name of expected) {
        const body = functions.find(text => text.split(" ", 1)[0].endsWith(`/buffers/${name}`));
        assert.match(body, /loop \$[^\n]*-binary-result-pipeline/);
      }
    }
    for (const candidate of candidates.slice(1)) {
      const body = wat(candidate).find(text => text.split(" ", 1)[0].endsWith("/buffers/pcmMix"));
      const loop = /loop \$[^\n]*-binary-result-pipeline\n([\s\S]*?)br_if \$[^\n]*-binary-result-pipeline/.exec(body)?.[1];
      assert.ok(loop);
      const operations = loop.match(/\b(?:i16x8\.add_sat_s|v128\.load|v128\.store)\b/g);
      assert.ok(operations?.includes("i16x8.add_sat_s") &&
        operations.indexOf("v128.store") < operations.indexOf("i16x8.add_sat_s"), candidate);
    }
  }
} else if (parityStream) {
  const modes = paritySelected ? ["peel4", "peel8"] : ["peel4", "peel8", "shift1", "shift2", "shift8"];
  const parityVariant = (name, mode) => variant("wago", undefined, name, {
    AS_SIMD_UNARY_SHIFTED_STREAM: undefined, AS_SIMD_BINARY_SHIFTED_STREAM: undefined, AS_SIMD_BINARY_PEEL: undefined,
    AS_SIMD_TERNARY_PARITY_STREAM: mode,
  });
  const candidates = modes.map(mode => parityVariant(`parity-${mode}-wago`, mode));
  const selected = paritySelected ? parityVariant("parity-selected-wago", undefined) : undefined;
  const control = paritySelected ? parityVariant("parity-prior-wago", "0") : `${out}/wago.wasm`;
  verify(control, [...candidates, ...(selected ? [selected] : [])], new Set(["raidParity"]));
  function parityInterior(functions, index = 0) {
    const body = functions.find(text => text.split(" ", 1)[0].endsWith("/buffers/raidParity"));
    const loops = [...body.matchAll(/^( +)loop (\$[^\n]*-parity(?:-[48])?-interior)\n([\s\S]*?)^\1end$/gm)];
    const loop = loops[index];
    assert.ok(loop, `raidParity interior ${index}`);
    assert.doesNotMatch(loop[3], /i8x16\.shuffle/);
    return normalizeLocals(loop[3].replace(/^ +/gm, "").replaceAll(loop[2], "$parity"));
  }
  for (const [index, mode] of modes.entries()) {
    const functions = wat(candidates[index]);
    if (mode.startsWith("shift")) {
      assert.equal(shiftedLoop(functions, "raidParity").match(/i8x16\.shuffle/g)?.length, 4, mode);
    } else {
      parityInterior(functions);
    }
  }
  run(process.execPath, ["corpora/stream-order/traps.mjs", "--parity-stream", `${out}/plain.wasm`, ...candidates]);
  if (selected) {
    assert.deepEqual(readFileSync(selected), readFileSync(`${out}/wago.wasm`));
    for (const [index, candidate] of candidates.entries())
      assert.equal(parityInterior(wat(selected), index), parityInterior(wat(candidate)), modes[index]);
    run(process.execPath, ["corpora/stream-order/traps.mjs", "--long-pipeline", `${out}/plain.wasm`, selected]);
  }
} else if (suite === "shifted-binary-selected") {
  const control = variant("wago", undefined, "shift-binary-off-wago", { AS_SIMD_UNARY_SHIFTED_STREAM: undefined });
  const candidate = variant("wago", undefined, "shift-both-inputs-wago", {
    AS_SIMD_UNARY_SHIFTED_STREAM: undefined, AS_SIMD_BINARY_SHIFTED_STREAM: "both-inputs",
  });
  const late = [1, 2].map(phase => variant("wago", undefined, `shift-late${phase}-wago`, {
    AS_SIMD_UNARY_SHIFTED_STREAM: undefined, AS_SIMD_BINARY_SHIFTED_STREAM: "late-inputs",
    AS_SIMD_BINARY_SHIFTED_PHASE: String(phase),
  }));
  const compiledDefault = variant("wago", undefined, "shift-binary-default-wago", {
    AS_SIMD_UNARY_SHIFTED_STREAM: undefined, AS_SIMD_BINARY_SHIFTED_STREAM: undefined,
  });
  const selected = new Set(["pcmResidual", "lumaBlend"]);
  verify(control, [`${out}/wago.wasm`], selected);
  assert.deepEqual(readFileSync(compiledDefault), readFileSync(`${out}/wago.wasm`));
  const defaults = wat(compiledDefault);
  assert.equal(shiftedLoop(defaults, "pcmResidual"), shiftedLoop(wat(candidate), "pcmResidual"));
  assert.equal(shiftedLoop(defaults, "lumaBlend"), shiftedLoop(wat(late[0]), "lumaBlend"));
  for (const name of selected)
    assert.equal(shiftedLoop(defaults, name, 1), shiftedLoop(wat(late[1]), name), name);
  run(process.execPath, ["corpora/stream-order/traps.mjs", "--shifted-binary",
    `${out}/plain.wasm`, compiledDefault]);
} else if (suite === "shifted-binary-peel-js-selected") {
  const selected = new Map([["pcmMix", "pipe8"], ["pcmResidual", "pipe4"], ["lumaBlend", "pairs4"]]);
  const control = `${out}/v8.wasm`;
  const compiledDefault = variant("v8", undefined, "binary-peel-default-v8", { AS_SIMD_BINARY_PEEL: undefined });
  verify(control, [compiledDefault], new Set(selected.keys()));
  const tuned = wat(compiledDefault);
  for (const [name, mode] of selected) {
    const candidate = variant("v8", undefined, `binary-peel-${mode}-v8`, { AS_SIMD_BINARY_PEEL: mode });
    assert.equal(peeledInterior(tuned, name), peeledInterior(wat(candidate), name), name);
  }
  const jsc = variant("jsc", undefined, "binary-peel-default-jsc", { AS_SIMD_BINARY_PEEL: undefined });
  assert.deepEqual(readFileSync(jsc), readFileSync(`${out}/jsc.wasm`));
  run(process.execPath, ["corpora/stream-order/traps.mjs", "--long-pipeline", `${out}/plain.wasm`, compiledDefault]);
} else if (storePeel || storeShuffle) {
  const paired = new Set(["pcmMix", "pcmResidual", "lumaBlend", "bitmapDifference"]);
  for (const engine of ["v8", "jsc", "wago"]) {
    const [shared, ...candidates] = (storeShuffle ? ["pipe8", "store-pipe8", "store-shuffle1", "store-shuffle8"] :
      ["pipe8", "store-pipe8"]).map(mode =>
      variant(engine, undefined, `binary-peel-${mode}-${engine}`, { AS_SIMD_BINARY_PEEL: mode }));
    verify(shared, candidates, paired);
    for (const candidate of candidates) {
      const functions = wat(candidate);
      if (candidate.includes("/binary-peel-store-shuffle")) {
        for (const name of paired) assert.equal(shiftedLoop(functions, name).match(/i8x16\.shuffle/g)?.length, 4, name);
      } else {
        const sharedWat = wat(shared);
        for (const name of paired) assert.equal(peeledInterior(functions, name), peeledInterior(sharedWat, name), name);
      }
    }
    run(process.execPath, ["corpora/stream-order/traps.mjs", "--shifted-binary",
      `${out}/plain.wasm`, shared, ...candidates]);
    if (storeShuffle) variant(engine, undefined, `binary-peel-shipping-${engine}`, {
      AS_SIMD_UNARY_SHIFTED_STREAM: undefined, AS_SIMD_BINARY_SHIFTED_STREAM: undefined,
      AS_SIMD_BINARY_PEEL: undefined, AS_SIMD_TERNARY_PARITY_STREAM: undefined,
    });
  }
} else if (jsPeel) {
  const paired = new Set(["pcmMix", "pcmResidual", "lumaBlend", "bitmapDifference"]);
  for (const engine of ["v8", "jsc"]) {
    const candidates = ["pairs4", "pipe4", "pipe8"].map(mode =>
      variant(engine, undefined, `binary-peel-${mode}-${engine}`, { AS_SIMD_BINARY_PEEL: mode }));
    verify(`${out}/${engine}.wasm`, candidates, paired);
    for (const candidate of candidates) {
      const functions = wat(candidate);
      for (const name of paired) peeledInterior(functions, name);
    }
    run(process.execPath, ["corpora/stream-order/traps.mjs", "--shifted-binary",
      `${out}/plain.wasm`, ...candidates]);
  }
} else if (suite === "shifted-binary-peeled" || binaryPeelSelected) {
  const paired = new Set(["pcmMix", "pcmResidual", "lumaBlend", "bitmapDifference"]);
  const modes = binaryPeelSelected ? ["pipe8"] : ["pairs4", "pipe4", "pipe8"];
  const candidates = modes.map(mode =>
    variant("wago", undefined, `binary-peel-${mode}-wago`, {
      AS_SIMD_UNARY_SHIFTED_STREAM: undefined, AS_SIMD_BINARY_SHIFTED_STREAM: undefined, AS_SIMD_BINARY_PEEL: mode,
    }));
  const compiledDefault = binaryPeelSelected && variant("wago", undefined, "binary-peel-selected-wago", {
    AS_SIMD_UNARY_SHIFTED_STREAM: undefined, AS_SIMD_BINARY_SHIFTED_STREAM: undefined, AS_SIMD_BINARY_PEEL: undefined,
  });
  const control = binaryPeelSelected ? variant("wago", undefined, "binary-peel-control-wago", {
    AS_SIMD_UNARY_SHIFTED_STREAM: undefined, AS_SIMD_BINARY_SHIFTED_STREAM: undefined,
  }) : `${out}/wago.wasm`;
  verify(control, compiledDefault ? [...candidates, compiledDefault] : candidates, paired);
  for (const candidate of candidates) for (const name of paired) peeledInterior(wat(candidate), name);
  if (compiledDefault) {
    assert.deepEqual(readFileSync(compiledDefault), readFileSync(`${out}/wago.wasm`));
    const measured = wat(candidates[0]), selected = wat(compiledDefault);
    for (const name of paired) assert.equal(peeledInterior(selected, name), peeledInterior(measured, name), name);
  }
  run(process.execPath, ["corpora/stream-order/traps.mjs", "--shifted-binary",
    `${out}/plain.wasm`, ...candidates, ...(compiledDefault ? [compiledDefault] : [])]);
} else if (suite === "shifted-binary-late") {
  const paired = new Set(["pcmMix", "pcmResidual", "lumaBlend", "bitmapDifference"]);
  const byteMaps = new Set(["lumaBlend", "bitmapDifference"]);
  for (const phase of [1, 2]) {
    const early = variant("wago", undefined, `shift-early${phase}-wago`, {
      AS_SIMD_UNARY_SHIFTED_STREAM: undefined, AS_SIMD_BINARY_SHIFTED_STREAM: "both-inputs",
      AS_SIMD_BINARY_SHIFTED_PHASE: String(phase),
    });
    const late = variant("wago", undefined, `shift-late${phase}-wago`, {
      AS_SIMD_UNARY_SHIFTED_STREAM: undefined, AS_SIMD_BINARY_SHIFTED_STREAM: "late-inputs",
      AS_SIMD_BINARY_SHIFTED_PHASE: String(phase),
    });
    verify(`${out}/wago.wasm`, [early], paired);
    const supported = phase === 1 ? byteMaps : paired;
    verify(`${out}/wago.wasm`, [late], supported);
    const earlyWat = wat(early), lateWat = wat(late);
    for (const name of supported) {
      assert.equal(shiftedLoop(earlyWat, name).match(/i8x16\.shuffle/g)?.length, 8, name);
      assert.equal(shiftedLoop(lateWat, name).match(/i8x16\.shuffle/g)?.length, 4, name);
    }
    run(process.execPath, ["corpora/stream-order/traps.mjs", "--shifted-binary",
      `${out}/plain.wasm`, early, late]);
  }
} else if (suite === "shifted-binary") {
  const paired = new Set(["pcmMix", "pcmResidual", "lumaBlend", "bitmapDifference"]);
  verify(`${out}/wago.wasm`, ["first-input", "second-input", "both-inputs"].map(mode =>
    variant("wago", undefined, `shift-${mode}-wago`, {
      AS_SIMD_UNARY_SHIFTED_STREAM: undefined, AS_SIMD_BINARY_SHIFTED_STREAM: mode,
    })), paired);
} else if (suite === "shifted-selected") {
  const control = variant("wago", "pipe4", "shift-off-wago");
  const candidate = variant("wago", "pipe4", "shift-loads-wago", { AS_SIMD_UNARY_SHIFTED_STREAM: "loads" });
  const compiledDefault = variant("wago", undefined, "shift-default-wago", { AS_SIMD_UNARY_SHIFTED_STREAM: undefined });
  const selected = new Set(["pcmMagnitude", "vectorGain", "vectorBias", "complexConjugate"]);
  verify(control, [`${out}/wago.wasm`], selected);
  assert.deepEqual(readFileSync(compiledDefault), readFileSync(`${out}/wago.wasm`));
  const defaults = wat(compiledDefault), measured = wat(candidate);
  for (const name of selected) assert.equal(shiftedLoop(defaults, name), shiftedLoop(measured, name), name);
} else if (suite === "shifted") {
  verify(`${out}/wago.wasm`, ["loads", "stores", "both"].map(mode =>
    variant("wago", "pipe4", `shift-${mode}-wago`, { AS_SIMD_UNARY_SHIFTED_STREAM: mode })));
} else if (suite === "peeled") {
  verify(`${out}/wago.wasm`, [variant("wago", "pipe4", "peel-wago", { AS_SIMD_UNARY_STREAM_ALIGN: "1" })]);
} else if (suite === "selected") {
  variant("wago", "pipe4");
  assert.equal(manifest.sha256.wago, manifest.sha256["pipe4-wago"]);
  verify(wagoControl, [`${out}/wago.wasm`]);
} else {
  for (const engine of ["v8", "jsc", "wago"])
    verify(engine === "wago" ? wagoControl : `${out}/${engine}.wasm`,
      schedules.map(schedule => variant(engine, schedule)));
}
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
