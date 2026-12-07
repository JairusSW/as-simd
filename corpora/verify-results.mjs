import { rasterize } from "./horizontal-sum/scene-input.mjs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const corpus = fileURLToPath(new URL(".", import.meta.url));
const build = resolve(corpus, "../build/corpora");
function collectorPair(receipt, model, base, mode, order) {
  const modules = ["models/" + model + "-" + base, "models/" + model + "-links-" + mode];
  return [receipt, ...(order === "forward" ? modules : modules.reverse())];
}
const collectorPairs = [];
for (const model of ["canada", "citm_catalog", "twitter"])
  for (const engine of ["node", "bun"])
    for (const mode of ["store", "both"])
      for (const order of ["forward", "reverse"])
        collectorPairs.push(collectorPair(["hub-links", model, engine, mode, order].join("-"),
          model, "sample-x64", mode, order));
for (const trial of [2, 3])
  for (const base of ["sample-x64", "native"])
    for (const order of ["forward", "reverse"])
      collectorPairs.push(collectorPair(["hub-links-repeat", trial, base, order].join("-"),
        "citm_catalog", base, "both", order));
const managedRecordPairs = [];
for (const engine of ["node", "bun"]) for (const base of ["boxed", "inline", "native", "hand", "simd"]) {
  const modules = base === "simd" ? ["managed-records/native", "managed-records/native-auto"] : ["managed-records/" + base, "managed-records/auto"];
  const receipt = "hub-managed-final-" + engine + "-" + base + "-";
  managedRecordPairs.push([receipt + "forward", ...modules]);
  if (base === "hand" || base === "native" || base === "simd") managedRecordPairs.push([receipt + "reverse", ...modules.reverse()]);
}
const lanePairs = [];
for (const rule of ["clamp","magnitude"]) for (const engine of ["node", "bun"]) for (const base of ["plain","hand","control"]) {
  const receipt = "hub-" + rule + "-" + engine + "-" + base + "-";
  const dir = "lane-" + rule + "/";
  lanePairs.push([receipt + "forward", dir + base, dir + "auto"],
    [receipt + "reverse", dir + "auto", dir + base]);
}
const hashPairs = [];
for (const engine of ["node", "bun"])
  for (const [suite, baseline, variants] of [
    ["xxh64", "simd", ["control", "mixed", "gp"]],
    ["recurrence", "auto", ["control", "gp", "simd"]],
  ]) for (const variant of variants) {
    const prefix = ["hub", suite, engine, variant].join("-");
    const modules = [baseline, variant].map(v => "xxhash64/bench-" + v);
    if (suite === "recurrence") modules.reverse();
    hashPairs.push([prefix + "-forward", ...modules], [prefix + "-reverse", ...modules.reverse()]);
  }
for (const engine of ["node", "bun"]) for (const length of [16, 32, 256, 1048576]) {
  const prefix = "hub-xxhsize-" + engine + "-" + length + "-";
  hashPairs.push([prefix + "forward", "xxhash64/bench-simd", "xxhash64/bench-auto"],
    [prefix + "reverse", "xxhash64/bench-auto", "xxhash64/bench-simd"]);
}
for (const engine of ["node", "bun"]) for (const length of [256, 65536]) {
  for (const base of ["portable-disabled", "gp"]) {
    const prefix = ["arm64", "xxh64", engine, length, base].join("-");
    const modules = [base, "portable-enabled"].map(mode => "xxhash64/bench-" + mode);
    hashPairs.push([prefix + "-forward", ...modules], [prefix + "-reverse", ...modules.reverse()]);
  }
}
const compactPairs = [];
for (const engine of ["node", "bun"]) {
  const pair = (prefix, base, candidate) => {
    const dir = "compact-backedge/";
    compactPairs.push([prefix + "-forward", dir + base, dir + candidate],
      [prefix + "-reverse", dir + candidate, dir + base]);
  };
  pair("hub-compact-" + engine, "off", "on");
  for (const mode of ["on", "separate", "relative"]) {
    pair("arm64-sentinel-" + engine + "-" + mode, "off", mode);
    if (mode !== "on") pair("hub-sentinel-" + engine + "-" + mode, "off", mode);
  }
  for (const base of ["off", "relative", "hand"]) {
    if (base !== "relative") pair("arm64-endptr-" + engine + "-" + base, base, "auto");
    pair("hub-endptr-" + engine + "-" + base, base, "auto");
  }
  for (const base of ["off", "hand", "x64"])
    pair("hub-groupcursor-" + engine + "-" + base, base, "group");
  for (const length of [64, 1024, 1048576])
    pair("hub-cursorsize-" + engine + "-" + length, "off", "auto");
}
const reductionPairs = [];
for (const engine of ["node","bun"]) {
  const add = (prefix,dir,base,candidate) => {
    const a=dir+"/"+base, b=dir+"/"+candidate;
    reductionPairs.push([prefix+"-forward",a,b],[prefix+"-reverse",b,a]);
  };
  for (const host of ["hub", "arm64"]) for (const base of ["plain", "auto", "fused"])
    add([host, "zlibautofused", engine, base].join("-"), "zlib", "app-" + base, "app-auto-fused");
  for (const base of ["auto", "fused"])
    add(["hub", "zlibbulk", engine, base].join("-"), "zlib", "app-" + base, "app-bulk");
  for (const base of ["auto", "hand"])
    add(["hub", "zlibfused", engine, base].join("-"), "zlib", "app-" + base, "app-fused");
  for (const host of ["hub", "arm64"]) for (const base of ["indexed-off", "indexed-hand", "plain"])
    add([host, "zlibchecksum", engine, base].join("-"), "zlib", "app-" + base, "app-indexed");
  for (const base of ["swar", "plain", "auto"])
    add(["hub", "zlibindexed", engine, base].join("-"), "zlib", "app-" + base, "app-indexed");
  for (const base of ["swar-off", "swar-hand", "plain"])
    add(["hub", "zlibswar", engine, base].join("-"), "zlib", "app-" + base, "app-swar");
  for (const mode of ["mixed", "pairs"]) for (const base of ["auto", "hand"])
    add(["hub", "zlib" + mode, engine, base].join("-"), "zlib", "app-" + base, "app-" + mode);
  for (const host of ["hub", "arm64"]) for (const base of ["plain", "off", "hand"])
    add([host, "zlib", engine, base].join("-"), "zlib", "app-" + base, "app-auto");
  for (const size of [512, 65536]) for (const base of ["plain", "hand"])
    add(["hub", "scalarc16", engine, size, base].join("-"), "flac", "stream-" + base, "stream-auto");
  for(const host of ["hub","arm64"]) for(const base of ["off","plain","hand","direct"])
    add([host,"raster",engine,base].join("-"),"horizontal-sum","scene-"+base,"scene-auto");
  for (const host of ["hub", "arm64"])
    for (const base of ["bits-plain", "bits-off", "bits-hand", "bits-direct"])
      add([host, "hsumbits", engine, base].join("-"), "horizontal-sum", base, "bits-auto");
  for (const [series, candidate, bases] of [
    ["hsumnarrow", "narrow-auto", ["narrow-plain", "narrow-hand", "narrow-direct"]],
    ["hsumentry", "narrow-count", ["narrow-plain", "narrow-auto", "narrow-hand", "narrow-direct"]],
  ]) for (const host of ["hub", "arm64"]) for (const base of bases)
    add([host, series, engine, base].join("-"), "horizontal-sum", base, candidate);
  for (const base of ["assoc-plain", "assoc-off"])
    add(["hub", "hsumassoc", engine, base].join("-"), "horizontal-sum", base, "assoc-auto");
  for(const model of ["encoder","canada","citm_catalog","twitter"])
    add("hub-specialize-"+engine+"-"+model,"specialization",model+"-off",model+"-on");
  for(const host of ["hub","arm64"]) for(const [series, candidate, bases] of [
    ["hsum","on",["off","plain","hand","direct"]],
    ["hsumgroup","auto",["plain","on","direct","hand"]],
    ["hsumlanes","lanes-auto",["lanes-plain","lanes-hand","lanes-direct"]],
  ]) for(const base of bases)
    add([host,series,engine,base].join("-"),"horizontal-sum",base,candidate);
}
const equalityPairs = [];
for (const engine of ["node", "bun"]) {
  const add = (host, series, base, candidate, label=base) => {
    const prefix = [host,series,engine,label].join("-");
    const modules = [base,candidate].map(name=>"vector-equality/"+name);
    equalityPairs.push([prefix+"-forward",...modules],[prefix+"-reverse",...modules.reverse()]);
  };
  for (const base of ["off","plain","hand"]) add("hub","equality",base,"on");
  for (const base of ["utf-off","utf-plain"]) add("hub","equality",base,"utf-on");
  for (const base of ["gp","vectors"]) add("hub","eqmix",base,"mix");
  for (const host of ["hub","arm64"]) for (const [base,candidate] of [
    ["off","late"],["off","combined"],["on","combined"],["hand","combined"],
  ]) add(host,"inlines",base,candidate,base+"-"+candidate);
}
const endianPairs = [];
for (const engine of ["node", "bun"]) {
  const add = (prefix, base, candidate) => {
    const modules = [base, candidate].map(name => "endian/" + name);
    endianPairs.push([prefix + "-forward", ...modules], [prefix + "-reverse", ...modules.reverse()]);
  };
  for (const host of ["hub", "arm64"]) for (const [series, candidate, bases] of [
    ["endian", "auto", ["old", "plain", "hand", "rot"]],
    ["wordperm", "wide", ["swar", "auto", "hand"]],
    ["permwidth", "wide4", ["wide", "auto", "hand"]],
    ["permfinal", "last", ["swar", "auto", "hand"]],
  ]) {
    for (const base of bases) add([host, series, engine, base].join("-"), base, candidate);
  }
  add("hub-appswizzle-canada-"+engine+"-app-fixed","app-fixed","app-selected");
  add("hub-appswizzle-"+engine+"-app-fixed","app-fixed","app-selected");
  add("hub-permcode-"+engine+"-auto","auto","swizzle");
  for (const length of [16,32,64,256,1024,65536]) {
    add("hub-permsize-" + engine + "-" + length,"swar","wide4");
    add("hub-permtail-" + engine + "-" + length,"wide4","last");
  }
}
const wordUtfPairs = [];
for (const engine of ["node","bun"]) {
  const add = (prefix, a, c) => {
    const modules = [a,c].map(name => "utf-word-packing/" + name);
    wordUtfPairs.push([prefix+"-forward",...modules],[prefix+"-reverse",...modules.reverse()]);
  };
  for (const gp of [0,1,2]) add("hub-decodeload-"+engine+"-"+gp,"simd-auto","prefix-"+gp);
  add("hub-wordutf-"+engine,"plain","pair");
  for (const base of ["native","installed-swar"])
    add(["hub","docwordutf",engine,base].join("-"),base,"installed-1");
  add("hub-docsimdutf-"+engine+"-native","native","simd-auto");
  for (const host of ["hub", "arm64"]) {
    for (const base of ["plain","pair"]) add([host,"packutf",engine,base].join("-"),base,"auto");
    for (const base of ["installed-0","pair","native","installed-swar"])
      add([host,"libwordutf",engine,base].join("-"),base,"installed-1");
  }
  for (const repeats of [1,8,64]) for (const base of ["installed-swar","native"])
    add(["hub","sizeutf",engine,repeats,base].join("-"),base,"installed-1");
}
const lengthPairs = [];
for (const engine of ["node", "bun"]) {
  const add = (prefix, a, b) => {
    const base = "packed-length/" + a, candidate = "packed-length/" + b;
    lengthPairs.push([prefix + "-forward", base, candidate], [prefix + "-reverse", candidate, base]);
  };
  for (const mode of ["lookup", "compare", "lookup4", "compare4"])
    add("hub-packedlength-" + engine + "-" + mode, "x64", mode);
  for (const base of ["plain", "x64", "compare4"])
    add("hub-batchcount-" + engine + "-" + base, base, "auto");
  for (const base of ["portable-off", "compare4"])
    add("arm64-batchcount-" + engine + "-" + base, base, "portable");
  for (const mode of ["width2", "width8", "portable"])
    add("hub-countwidth-" + engine + "-" + mode, mode === "portable" ? "portable-off" : "auto", mode);
  add("hub-utfpayload-" + engine, "plain", "portable");
  for (const host of ["hub", "arm64"]) for (const base of ["plain", "compare4"])
    add(host + "-utfbatch-" + engine + "-" + base, base, "portable");
}
const packedCohortPairs = [];
for (const [host, target, bases] of [
  ["hub", "x64", ["sparse-x64-off", "sparse-blocks"]],
  ["arm64", "masks", ["sparse-masks-off", "sparse-portable-off"]],
]) for (const engine of ["node", "bun"]) for (const base of bases) {
  const prefix = [host, "sparselocal", engine, base].join("-");
  const candidate = "sparse-" + target + "-local";
  packedCohortPairs.push([prefix + "-forward", base, candidate], [prefix + "-reverse", candidate, base]);
}

for (const engine of ["node", "bun"]) {
  for (const base of ["sparse-direct", "cohort-packed-masks"]) {
    const prefix = "hub-sparseblocks-" + engine + "-" + base;
    packedCohortPairs.push([prefix + "-forward", base, "sparse-blocks"],
      [prefix + "-reverse", "sparse-blocks", base]);
  }
  for (const [series, candidate] of [["sparse", "cohort-sparse"], ["sparsedirect", "sparse-direct"]]) {
    const prefix = "hub-" + series + "-" + engine;
    packedCohortPairs.push([prefix + "-forward", "cohort-packed-masks", candidate],
      [prefix + "-reverse", candidate, "cohort-packed-masks"]);
  }
}
for (const engine of ["node", "bun"]) {
  for (const [series, control, candidate] of [
    ["packedcohort", "cohort-packed-control", "cohort-packed-current"],
    ["maskcohort", "cohort-packed-ctors", "cohort-packed-masks"],
    ["inlinecohort", "cohort-packed-ctors", "cohort-packed-inline"],
    ["ctorcohort", "cohort-packed-current", "cohort-packed-ctors"],
  ]) for (const base of ["index-native", control]) {
    const prefix = ["hub", series, engine, base].join("-");
    packedCohortPairs.push([prefix + "-forward", base, candidate], [prefix + "-reverse", candidate, base]);
  }
}
const q15Pairs = [];
for (const [host, target] of [["arm64", "portable"], ["hub", "x64"]]) {
  for (const engine of ["node", "bun"]) {
    for (const base of host === "hub" ? ["plain", "off", "hand-plain"] : ["plain", "off"]) {
      const prefix = [host, "q15", engine, base].join("-");
      const before = "q15/" + target + "-" + base, after = "q15/" + target + "-auto";
      q15Pairs.push([prefix + "-forward", before, after], [prefix + "-reverse", after, before]);
    }
  }
}
const pairs = [
  ["arm64-chacha20-reuse-node-forward", "chacha20/swar-assignments", "chacha20/swar-reuse"],
  ["arm64-chacha20-reuse-node-reverse", "chacha20/swar-reuse", "chacha20/swar-assignments"],
  ...["plain", "swar", "swar-values"].flatMap(base => {
    const prefix = "arm64-chacha20-assignments-node-" + base + "-";
    return [[prefix + "forward", "chacha20/" + base, "chacha20/swar-assignments"],
      [prefix + "reverse", "chacha20/swar-assignments", "chacha20/" + base]];
  }),
  ...q15Pairs,
  ...packedCohortPairs,
  ...reductionPairs,
  ...equalityPairs,
  ...endianPairs,
  ...wordUtfPairs,
  ...lengthPairs,
  ...compactPairs,
  ...hashPairs,
  ...[
    ["hub-wordbits", ["plain", "hand"], "auto"],
    ["hub-lanebits", ["simd", "hand-lanes"], "simd-auto"],
    ["hub-splitbits", ["simd", "simd-auto", "hand-lanes"], "split"],
    ["arm64-splitbits", ["simd", "hand-lanes"], "split"],
  ].flatMap(([series, baselines, candidate]) => ["node", "bun"].flatMap(engine => baselines.flatMap(base => {
    const prefix = series + "-" + engine + "-" + base + "-";
    return [[prefix + "forward", "word-popcount/" + base, "word-popcount/" + candidate],
      [prefix + "reverse", "word-popcount/" + candidate, "word-popcount/" + base]];
  }))),
  ...["node", "bun"].flatMap(engine => ["plain", "off", "hand"].flatMap(base => {
    const prefix = "hub-chacha20-" + engine + "-" + base + "-";
    return [[prefix + "forward", "chacha20/" + base, "chacha20/auto"],
      [prefix + "reverse", "chacha20/auto", "chacha20/" + base]];
  })),
  ...["plain", "mixed", "hand"].flatMap(base => {
    const prefix = "hub-finalizers-bun-" + base + "-";
    const modes = [base, "gp"].map(mode => "alu-mix/finalizers-" + mode);
    return [[prefix + "forward", ...modes], [prefix + "reverse", ...modes.reverse()]];
  }),
  ...lanePairs,
  ...[["0","1"], ["1","0"], ["plain","auto"], ["auto","plain"]].map(([a,b]) =>
    ["arm64-bit-select-" + a, "bit-select/" + a, "bit-select/" + b]),
  ...["node", "bun"].flatMap(engine => [
    ...[65536, 1048576].flatMap(length => ["plain", "auto"].map(a => [
      "hub-median-" + engine + "-" + length + "-" + a, "bit-select/median-" + a,
      "bit-select/median-" + (a === "auto" ? "plain" : "auto"),
    ])),
    ...[0, 1].map(a => ["hub-bit-select-" + engine + "-" + a, "bit-select/" + a, "bit-select/" + (1-a)]),
    ...["plain", "hand", "control"].flatMap(base => {
      const prefix = "hub-masked-extrema-" + engine + "-" + base;
      return [[prefix + "-forward", "bit-select/" + base, "bit-select/auto"],
        [prefix + "-reverse", "bit-select/auto", "bit-select/" + base]];
    }),
  ]),
  ...managedRecordPairs,
  ...collectorPairs,
  ...["node", "bun"].map(engine =>
    ["hub-decimal-" + engine + "-native", "models/canada-native", "models/canada-decimal"]),
  ...["node", "bun"].flatMap(engine => ["forward", "reverse"].map(order => {
    const modules = ["models/canada-sample-x64", "models/canada-decimal"];
    return ["hub-decimal-" + engine + "-" + order, ...(order === "forward" ? modules : modules.reverse())];
  })),
  ...["node", "bun"].map(engine =>
    ["hub-flags-" + engine + "-native", "flag-counts/simd", "flag-counts/simd-auto"]),
  ...["node", "bun"].flatMap(engine => ["plain", "hand", "simd"].map(base =>
    ["hub-flags-" + engine + "-" + base, "flag-counts/" + base, "flag-counts/auto"])),
  ...["node","bun"].flatMap(engine => [
    ["hub-inline-bulk-" + engine, "record-copy/bulk", "record-copy/auto"],
    ...["plain","hand","boxed"].map(base => ["hub-inline-copy-" + base + "-" + engine, "record-copy/" + base, "record-copy/clear"]),
    ...["plain","hand","clear","boxed"].map(base => ["hub-final-inline-" + base + "-" + engine, "record-copy/" + base, "record-copy/auto"]),
  ]),
  ...["node","bun"].flatMap(engine => [
    ...["plain","hand-shuffle","control","swizzle"].map(base => ["hub-permutation-" + base + "-" + engine,
      "byte-permutations/" + (base === "swizzle" ? "auto" : base), "byte-permutations/shuffle"]),
    ...["plain","hand","hand-shuffle","control"].map(base => ["hub-final-permutation-" + base + "-" + engine,
      "byte-permutations/" + base, "byte-permutations/auto"]),
  ]),
  ...["node", "bun"].flatMap(engine => [
    ["hub-documents-default-" + engine, "installed-utf-native", "utf-pack-portable-1"],
    ...["native", "auto"].flatMap(base => [
      ["hub-documents-" + base + "-" + engine, base === "native" ? "installed-utf-native" : "utf-ascii-auto", "utf-ascii-resume"],
      ["hub-spaced-" + base + "-" + engine, base === "native" ? "installed-utf-native" : "utf-ascii-auto", "utf-ascii-spaced"],
    ]),
    ["arm64-utf-pack-" + engine, "utf-pack-portable-0", "utf-pack-portable-1"],
    ["hub-utf-ascii-" + engine, "utf-ascii-control", "utf-ascii-prefix"],
    ["hub-utf-pack-portable-forward-" + engine, "installed-utf-native", "utf-pack-portable-1"],
    ["hub-utf-pack-portable-reverse-" + engine, "utf-pack-portable-1", "installed-utf-native"],
    ["hub-utf-pack-control-" + engine, "utf-ascii-control", "utf-ascii-auto"],
    ["hub-utf-pack-native-" + engine, "installed-utf-native", "utf-ascii-auto"],
    ["hub-utf-pack-hand-" + engine, "utf-ascii-prefix", "utf-ascii-auto"],
    ["arm64-residual-" + engine, "frame-difference/plain", "frame-difference/auto"],
    ["hub-residual-" + engine, "frame-difference/plain", "frame-difference/auto"],
    ["hub-residual-saturated-" + engine, "frame-difference/saturated", "frame-difference/auto"],
  ]),
  ...[1048576, 16777216].map(bytes => [
    "hub-portable-streams-" + bytes, "relative-pointers/cohort-plain", "relative-pointers/cohort-candidate",
  ]),
  ...["node", "bun"].flatMap(engine => ["plain", "hand", "control"].map(base => [
    "hub-portable-streams-" + engine + "-" + base, "relative-pointers/cohort-" + base, "relative-pointers/cohort-candidate",
  ])),
  ...["hub-cursors-node", "hub-cursors-bun", "arm64-cursors-node"].flatMap(host =>
    ["relative", "separate"].flatMap(layout => [2, 4, 8].map(factor => [
      host + "-" + layout + "-" + factor, "relative-pointers/plain", "relative-pointers/" + layout + "-" + factor,
    ]))),
  ...["node", "bun"].flatMap(engine => [
    ["hub-saturating-final-" + engine, "saturating-mix/plain", "saturating-mix/auto"],
    ["hub-stereo-tuned-" + engine, "saturating-mix/stereo-plain", "saturating-mix/stereo-" + (engine === "node" ? "v8" : "jsc")],
    ...["plain", "hand"].map(base => ["hub-stereo-" + engine + "-" + base,
      "saturating-mix/stereo-" + base, "saturating-mix/stereo-auto"]),
    ...[1, 2, 3].map(repeat => ["hub-stereo-" + engine + "-compact-" + repeat,
      "saturating-mix/stereo-v8", "saturating-mix/stereo-auto"]),
  ]),
  ...["node", "bun"].flatMap(engine => ["swar", "vector"].flatMap(mode => [1, 2, 3].map(repeat => [
    "hub-string-entry-" + engine + "-" + mode + "-" + repeat, "models/twitter-current-x64", "models/twitter-entry-" + mode,
  ]))),
  ...["node", "bun"].flatMap(engine => [
    ...["indexed-plain", "bulk-hand", "indexed-unrolled"].map(base => [
      "hub-indexed-guard-" + engine + "-" + base, base, "indexed-auto",
    ]),
    ...["indexed-plain", "bulk-hand"].map(base => [
      "hub-indexed-bulk-" + engine + "-" + base, base, "indexed-unrolled",
    ]),
  ]),
  ...["node", "bun"].flatMap(engine => ["native", "hand", "swar-0"].map(base => [
    "hub-chains-" + engine + "-" + base, "chains-" + base, "chains-swar-1",
  ])),
  ...["node", "bun"].map(engine => [
    "hub-widened-" + engine, "frame-blend/widened", "frame-blend/widened-auto",
  ]),
  ...["node", "bun"].flatMap(engine => ["plain", "hand"].map(base => [
    "hub-blend-" + engine + "-" + base, "frame-blend/" + base, "frame-blend/auto",
  ])),
  ...["node", "bun"].flatMap(engine => [1,2,3].map(repeat => [
    "hub-model-literal-" + engine + "-" + repeat, "models/twitter-current-x64", "models/twitter-literal",
  ])),
  ...["hub", "arm64"].flatMap(host => ["node", "bun"].flatMap(engine => ["plain", "hand"].map(base => [
    host + "-key-" + engine + "-" + base, "nibble-gates/key-" + base,
    "nibble-gates/key-" + (host === "hub" ? "default" : "arm64"),
  ]))),
  ...["node", "bun"].flatMap(engine => [
    ["hub-swar-gate-" + engine, "nibble-gates/swar-plain", "nibble-gates/swar-x64"],
    ...["", "cipher-"].map(prefix => ["hub-gate-shift-" + prefix + engine,
      "nibble-gates/" + (prefix ? "cipher-shuffle" : "default"), "nibble-gates/" + prefix + "byte"]),
  ]),
  ...["shift", "jsc"].flatMap(engine => ["", "cipher-"].flatMap(prefix =>
    ["plain", prefix ? "hand-shuffle" : "hand", prefix ? "shuffle" : "default"].map(base => [
      "arm64-gate-" + engine + "-" + prefix + base, "nibble-gates/" + prefix + base, "nibble-gates/" + prefix + "byte",
    ]))),
  ...["hub-byte-swap-node-", "hub-byte-swap-bun-", "arm64-byte-swap-"].flatMap(host =>
    ["plain", "default", "hand-shuffle"].map(base => [host + base, "nibble-gates/cipher-" + base, "nibble-gates/cipher-shuffle"])),
  ...["node", "bun"].map(engine => ["hub-field-lookup-" + engine, "alu-mix/packed-2", "nibble-gates/field"]),
  ...["", "cipher-"].flatMap(prefix => ["plain", "hand"].flatMap(base => [
    ["arm64-nibble-gates-" + prefix + base, "nibble-gates/" + prefix + base, "nibble-gates/" + prefix + "default"],
    ...["node", "bun"].flatMap(engine => ["default", "x64"].map(profile => [
      "hub-nibble-gates-" + prefix + engine + "-" + profile + "-" + base,
      "nibble-gates/" + prefix + base, "nibble-gates/" + prefix + profile,
    ])),
  ])),
  ...[0, 4].map(base => ["hub-mca-" + base, "alu-mix/packed-" + base, "alu-mix/packed-2"]),
  ...["node", "bun"].map(engine => ["hub-model-arity-" + engine, "models/twitter-current-x64", "models/twitter-arity"]),
  ...["native", "handwritten", "current-default"].map(base => ["arm64-folded-" + base, "index-" + base, "index-folded-portable"]),
  ...["node", "bun"].flatMap(engine => ["portable", "x64"].flatMap(profile => [
    ["hub-folded-" + engine + "-" + profile, "index-current-" + (profile === "portable" ? "default" : profile), "index-folded-" + profile],
    ...["native","handwritten"].map(base => ["hub-release-" + engine + "-" + profile + "-" + base, "index-" + base, "index-folded-" + profile]),
  ])),
  ...[1048576,16777216].map(length => ["hub-release-x64-" + length, "index-native","index-folded-x64"]),
  ...["node", "bun"].flatMap(engine => ["current", "current-x64"].flatMap(profile => [
    ["hub-utf-" + engine + "-" + profile, "installed-utf-native", "installed-utf-" + profile],
    ...["canada", "citm_catalog", "twitter"].map(name => ["hub-model-" + engine + "-" + profile + "-" + name, "models/" + name + "-native", "models/" + name + "-" + profile]),
  ])),
  ...["portable", "arm64"].flatMap(profile => ["native", "handwritten"].map(base =>
    ["arm64-invariants-" + profile + "-" + base, "index-" + base, "index-invariants-" + profile])),
  ...["native", "arm64", "handwritten"].map(base =>
    ["arm64-invariants-cross-" + base, "index-" + base, "index-invariants-jsc"]),
  ...["native", "handwritten"].map(base => ["arm64-common-" + base, "index-" + base, "index-current-default"]),
  ...["native", "x64", "handwritten"].map(base => ["hub-anchored-" + base, "index-" + base, "index-invariants-x64"]),
  ...[16, 64, 1024, 1048576, 16777216].flatMap(size => ["native", "x64"].map(base =>
    ["hub-anchored-" + size + "-" + base, "index-" + base, "index-invariants-x64"])),
  ...[1048576, 16777216].map(size => ["hub-common-x64-" + size, "index-native", "index-current-x64"]),
  ...["node", "bun"].flatMap(engine => [
    ["hub-hand-hoist-" + engine, "invariant-hand", "index-current-x64"],
    ...["native", "handwritten"].flatMap(base => [
      ["hub-common-" + engine + "-" + base, "index-" + base, "index-current-default"],
      ...["portable", "jsc"].map(profile => ["hub-invariants-" + engine + "-" + profile + "-" + base, "index-" + base, "index-invariants-" + profile]),
    ]),
  ]),
  ...["native", "handwritten"].map(base => ["hub-revec-" + base, "index-" + base, "index-x64"]),
  ...["node", "bun"].flatMap(engine => [2, 6].map(limit => {
    const profile = engine === "node" ? "x64" : "jsc";
    return ["hub-constants-" + engine + "-" + limit, "index-" + profile, "index-constants-" + profile + "-" + limit];
  })),
  ...["node", "bun"].flatMap(engine => ["repeat", "flatten"].map(variant => {
    const profile = engine === "node" ? "x64" : "jsc";
    return ["hub-pipeline-" + engine + "-" + variant, "index-" + profile, "index-pipeline-" + profile + "-" + variant];
  })),
  ...["plain", "hand", "portable-off"].map(base => ["arm64-nibble-" + base, "erasure/" + base, "erasure/default"]),
  ...["node", "bun"].flatMap(engine => [1048576, 16777216].flatMap(length =>
    ["plain", "hand"].map(base => [
      "hub-recovery-size-" + engine + "-" + length + "-" + base,
      base === "plain" ? "erasure-lanes/plain" : "erasure-bytes/hand",
      "erasure-lanes/" + (engine === "node" ? "v8" : "jsc"),
    ]),
  )),
  ...["node", "bun"].flatMap(engine => [1, 2, 12, 111, 222].map(schedule => [
    "hub-float-" + engine + "-" + schedule, "float-mix/0", "float-mix/" + schedule,
  ])),
  ...["node", "bun"].flatMap(engine => ["swar", "lanes", "bytes"].map(form => [
    "hub-swar-lookup-" + engine + "-" + form, "erasure-" + form + (form === "bytes" ? "/hand" : "/plain"),
    "erasure-swar/auto",
  ])),
  ...["node", "bun"].flatMap(engine => ["plain", "hand"].map(base => [
    "hub-recovery-lanes-" + engine + "-" + base, base === "plain" ? "erasure-lanes/plain" : "erasure-bytes/hand",
    "erasure-lanes/" + (engine === "node" ? "v8" : "jsc"),
  ])),
  ...["node", "bun"].flatMap(engine => [
    ...["plain", "hand", "portable-off"].map(base => ["hub-portable-nibble-" + engine + "-" + base, "erasure/" + base, "erasure/portable-on"]),
    ...["plain", "hand"].map(base => ["hub-byte-recovery-" + engine + "-" + base, "erasure-bytes/" + base, "erasure-bytes/" + (engine === "node" ? "v8" : "jsc")]),
  ]),
  ...["node", "bun"].flatMap(engine => [
    ["hub-nibble-hand-" + engine, "erasure/plain", "erasure/hand"],
    ...["plain", "hand"].map(base => ["hub-nibble-auto-" + engine + "-" + base, "erasure/" + base, "erasure/table"]),
    ...["plain", "hand", "table"].map(base => ["hub-nibble-stores-" + engine + "-" + base, "erasure/" + base, "erasure/all"]),
  ]),
  ...["node", "bun"].flatMap((engine) => ["plain", "0"].map((base) => [
    "hub-recovery-" + engine + "-" + base, "erasure/" + base,
    "erasure/" + (engine === "node" ? "1" : "jsc-trial"),
  ])),
  ...["node", "bun"].flatMap((engine) => ["gp", "packed"].flatMap((kind) => {
    const stem = kind === "gp" ? "auto" : "auto-packed";
    const candidate = "alu-mix/" + stem + (engine === "node" ? "-1" : "-jsc");
    return [
      ["hub-auto-plain-" + engine + "-" + stem, "alu-mix/" + stem + "-plain", candidate],
      ...[stem + "-0", kind + "-0", kind + "-2", kind + "-4"].map(ref => [
        "hub-auto-mix-" + engine + "-" + ref, "alu-mix/" + ref, candidate,
      ]),
    ];
  })),

  ...[0, 4].flatMap((base) => [
    ...["node", "bun"].flatMap((engine) => [1, 2, 3].map((gp) => [
      "hub-packed-alu-" + engine + "-" + base + "-" + gp,
      "alu-mix/packed-" + base, "alu-mix/packed-" + gp,
    ])),
    ...[1, 2, 3].map((r) => [
      "hub-packed-confirm-" + base + "-" + r, "alu-mix/packed-" + base, "alu-mix/packed-2",
    ]),
  ]),
  ...["node", "bun"].flatMap((engine) => [
    ...[1, 2, 3, 4].map((gp) => [
      "hub-alu-" + engine + "-" + gp, "alu-mix/gp-0", "alu-mix/gp-" + gp,
    ]),
    ...[1, 2, 3].flatMap((round) => [0, 4].map((base) => [
      "hub-alu-confirm-" + engine + "-" + base + "-" + round,
      "alu-mix/gp-" + base, "alu-mix/gp-2",
    ])),
  ]),
  ...["plain", "hand", "auto-0"].map((mode) => [
    "hub-tagged-" + mode, "tagged-lookup/" + mode, "tagged-lookup/auto-1",
  ]),
  ...["node", "bun"].flatMap((engine) => [
    ...["plain", "hand", "auto-0"].map((mode) => [
      "hub-branch-shared-" + engine + "-" + mode,
      "branch-masks/" + mode,
      "branch-masks/shared",
    ]),
    ...["plain", "hand", "shared", "best"].map((mode) => [
      "hub-branch-sentinel-" + engine + "-" + mode,
      "branch-masks/" + (mode === "best" ? "hand-sentinel" : mode),
      "branch-masks/auto-1",
    ]),
    ...["canada", "citm_catalog", "twitter"].map((name) => [
      "hub-model-share-" + engine + "-" + name,
      "models/" + name + "-x64",
      "models/" + name + "-shared-mask",
    ]),
  ]),
  ...["twitter", "citm_catalog", "canada"].flatMap((name) =>
    ["fixed", "ranges"].map((variant) => [
      "hub-short-copy-" + name + "-" + variant,
      "short-copy/" + name + "-control",
      "short-copy/" + name + "-" + variant,
    ]),
  ),
  ...["hand", "native", "swar-0"].map((mode) => [
    "hub-sign-auto-" + mode,
    "signs-" + mode,
    "signs-swar-1",
  ]),
  ...["separate", "native", "swar-0"].map((mode) => [
    "hub-sign-hand-" + mode,
    "signs-" + mode,
    "signs-hand",
  ]),
  ...["linked-records-0", "imported-records-native", "records-hand"].map(
    (mode) => ["hub-linked-" + mode, mode, "linked-records-1"],
  ),
  ["hub-methods-native", "methods-native", "methods-packed"],
  ["hub-methods-swar-0", "methods-swar-0", "methods-packed"],
  ["hub-methods-fused-native", "methods-native", "methods-swar-1"],
  ["hub-methods-fused-swar-0", "methods-swar-0", "methods-swar-1"],
  ["hub-methods-fused-swar-1", "methods-packed", "methods-swar-1"],
  ...[1, 2, 3].flatMap((n) => [
    ["hub-confirm-bun-" + n, "index-native", "index-jsc"],
    ["hub-confirm-node-" + n, "index-native", "index-x64"],
  ]),
  ["hub-independent-handwritten", "hand-independent", "index-handwritten"],
  ["hub-independent-complement", "hand-independent", "index-x64"],
  ...[1048576, 16777216].map((n) => [
    "hub-jsc-tuned-" + n,
    "index-native",
    "index-jsc",
  ]),
  ...["canada", "citm_catalog", "twitter"].map((name) => [
    "hub-jsc-tuned-" + name,
    "models/" + name + "-native",
    "models/" + name + "-jsc",
  ]),
  ["hub-jsc-tuned-utf", "installed-utf-native", "installed-utf-jsc"],
  ...["bun", "node"].flatMap((engine) => [
    ["hub-merge-" + engine + "-native", "index-native", "index-jsc"],
    ["hub-merge-" + engine + "-handwritten", "index-handwritten", "index-jsc"],
    ["hub-merge-" + engine + "-complement", "index-x64", "index-jsc"],
  ]),
  ["hub-jsc-native", "index-native", "index-x64"],
  ["hub-jsc-handwritten", "index-handwritten", "index-x64"],
  ...["index-portable", "scheduled-portable"].map((mode) => [
    "hub-jsc-" + mode,
    "index-native",
    mode,
  ]),
  ...[65536, 1048576, 16777216].map((n) => [
    "hub-jsc-size-" + n,
    "index-native",
    "index-x64",
  ]),
  ...["canada", "citm_catalog", "twitter"].map((name) => [
    "hub-jsc-model-" + name,
    "models/" + name + "-native",
    "models/" + name + "-x64",
  ]),
  ["hub-jsc-utf", "installed-utf-native", "installed-utf-x64"],
  ["hub-stream-order-native", "stream-order", "index-native"],
  ["hub-stream-order-handwritten", "stream-order", "index-handwritten"],
  ["hub-stream-order-complement", "stream-order", "index-x64"],
  ["hub-bounded-native", "index-relaxed-plain", "index-relaxed-1"],
  ["hub-bounded-handwritten", "index-relaxed-hand", "index-relaxed-1"],
  ["hub-bounded-relaxed-0", "index-relaxed-0", "index-relaxed-1"],
  ["hub-bounded-shift", "index-relaxed-0", "index-relaxed-shift"],
  ...["plain", "0", "shift"].map((mode) => [
    "hub-validate-bounded-" + mode,
    "validate-relaxed-" + mode,
    "validate-relaxed-1",
  ]),
  ...["swar-0", "native"].map((mode) => [
    "hub-indexed-words-" + mode,
    "shared-" + mode,
    "shared-swar-1",
  ]),
  ...[8, 16].map((n) => [
    "hub-single-stream-" + n,
    "index-x64",
    "index-single-" + n,
  ]),
  ...[64, 1024, 65536, 1048576, 16777216].map((n) => [
    "hub-stream-size-" + n,
    "index-native",
    "index-single-16",
  ]),
  ...[128, 256].flatMap((n) => [
    ["hub-stream-small-" + n, "index-x64", "index-single-16"],
    ["hub-stream-tail-" + n, "index-x64", "index-single-tail"],
  ]),
  ["hub-stream-hand", "index-handwritten", "index-single-16"],
  ["hub-cohort-auto-vs-hand", "index-handwritten", "index-x64-pre-complement"],
  ["hub-cohort-hand-vs-plain", "index-native", "index-handwritten"],
  ["hub-complement-index-native", "index-native", "index-x64"],
  ["hub-complement-index-handwritten", "index-handwritten", "index-x64"],
  ["hub-complement-rows", "index-x64-pre-complement", "index-x64"],
  ["hub-complement-1048576", "index-native", "index-x64"],
  ["hub-complement-16777216", "index-native", "index-x64"],
  ...["0", "hand", "plain"].map((mode) => [
    "hub-sparse-" + mode,
    "sparse-" + mode,
    "sparse-1",
  ]),
  ["hub-shift-index-native", "index-native", "index-shift-aggressive"],
  ["hub-shift-rows", "index-x64-pre-complement", "index-shift-aggressive"],
  ["hub-installed-utf", "installed-utf-native", "installed-utf-x64"],
  ...["hand", "swar-0", "bulk", "native"].map((mode) => [
    "hub-generic-copy-" + mode,
    "generic-" + mode,
    "generic-swar-1",
  ]),
  ["hub-generic-copy-hand-repeat", "generic-hand", "generic-swar-1"],
  ["hub-cursors-plain", "shared-native", "shared-cursors"],
  ["hub-utf-window-native", "length-native", "length-window-1"],
  ["hub-utf-window-window-0", "length-window-0", "length-window-1"],
  ["hub-utf-sentinel-native", "length-native", "length-x64-1"],
  ["hub-utf-sentinel-window-1", "length-window-1", "length-x64-1"],
  ["hub-utf-sentinel-reverse", "length-native", "length-x64-1"],
  [
    "hub-imported-records-native",
    "imported-records-native",
    "imported-records-x64",
  ],
  [
    "hub-imported-records-isolated",
    "imported-records-isolated",
    "imported-records-x64",
  ],
  ["hub-imported-records-hand", "records-hand", "imported-records-x64"],
  ["hub-count-groups", "index-x64-pre-complement", "index-x64-groups"],
  ["hub-portable-scheduler-masks", "scheduled-portable", "scheduled-arm64"],
  ["hub-portable-scheduler-native", "index-native", "scheduled-portable"],
  ["hub-portable-scheduler-portable", "index-portable", "scheduled-portable"],
  ["hub-cursors-offset", "shared-offset", "shared-cursors"],
  ["hub-cursors-hand", "shared-cursors", "index-x64-pre-complement"],
  ["hub-shared-offset", "shared-offset", "index-x64-pre-complement"],
  ...["masks", "scalar", "vector"].map((mode) => [
    "hub-byte-count-" + mode,
    "byte-count-" + mode,
    "index-x64-pre-complement",
  ]),
  ["hub-revectorize", "index-native", "index-x64-pre-complement"],
  ["hub-revectorize-control", "index-native", "index-x64-pre-complement"],
  ...["native", "isolated", "hand"].map((mode) => [
    "hub-utf16-classes-" + mode,
    "classes-" + mode,
    "classes-x64",
  ]),
  ["hub-record-simd-isolated", "records-x64-unfused", "records-x64"],
  ["hub-record-simd-vs-hand", "records-hand", "records-x64"],
  ["hub-record-simd", "records-native", "records-x64"],
  ["hub-record-transfers", "records-swar-0", "records-swar-1"],
  ["hub-record-vs-native", "records-native", "records-swar-1"],
  ["hub-record-vs-hand", "records-hand", "records-swar-1"],
  ["hub-paired-byte-masks", "mask-separate", "mask-paired"],
  ["hub-row-threshold-vs-hand", "hex-hand", "index-x64-pre-complement"],
  [
    "hub-row-threshold-isolated",
    "index-x64-no-rows",
    "index-x64-pre-complement",
  ],
  ["hub-row-threshold-native", "index-native", "index-x64-pre-complement"],
  ["hub-row-threshold-1mib", "index-native", "index-x64-pre-complement"],
  ["hub-row-threshold-16mib", "index-native", "index-x64-pre-complement"],
  ["hub-default-target", "index-native", "index-portable"],
  [
    "arm64-grouped-json-string",
    "json-string-native",
    "json-string-arm64-grouped",
  ],
  ["arm64-grouped-json-token", "json-token-native", "json-token-arm64-grouped"],
  ["arm64-bulk-memory", "bulk-native", "bulk-arm64"],
  ["arm64-bulk-memory-hand", "bulk-hand", "bulk-arm64"],
  ["hub-swar-load-reuse", "index-swar-boxed-loads", "index-swar"],
  ["hub-swar-reuse-vs-unfused", "index-swar-unfused", "index-swar"],
  ["hub-swar-reuse-vs-simd", "index-native", "index-swar"],
  ...["portable", "arm64"].map(mode => ["arm64-scheduler-" + mode, "index-" + mode, "scheduled-" + mode]),
  ["arm64-cohort-handwritten", "index-handwritten", "index-arm64"],
  ["arm64-byte-range", "index-native", "index-arm64"],
  ["hub-json-string-packed", "json-string-native", "json-string-x64-1"],
  ["hub-json-token-packed", "json-token-native", "json-token-x64"],
  ["hub-utf-length-threshold", "length-native", "length-window-0"],
  ["hub-bulk-memory", "bulk-native", "bulk-x64"],
  ["hub-bulk-memory-hand", "bulk-hand", "bulk-x64"],
  ...["canada", "citm_catalog", "twitter"].map((name) => [
    "hub-owned-" + name + "-scans",
    "models/" + name + "-native",
    "models/" + name + "-x64",
  ]),
];
const mapBytes = readFileSync(resolve(corpus,"../../json-as/assembly/__benches__/payloads/canada.min.json"));
const rings = JSON.parse(mapBytes).features[0].geometry.coordinates;
const maps = new Map();
for (const [width,height] of [[320,192],[1024,640],[2048,1280]]) {
  const frames = rasterize(rings,width,height), size=width*height;
  let sad=0,sse=0,light=0;
  for(let i=0;i<size;i++){
    const a=frames[i], diff=a-frames[size+i];
    sad+=Math.abs(diff); sse+=diff*diff; light+=a;
  }
  maps.set(width,{height,hash:createHash("sha256").update(frames).digest("hex"),expected:[sad>>>0,sse>>>0,light>>>0]});
}
for (const [receipt, baseline, candidate] of pairs) {
  const rows = readFileSync(
    resolve(corpus, "results", receipt + ".jsonl"),
    "utf8",
  )
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const modules = [baseline, candidate].map((name) =>
    readFileSync(resolve(build, name + ".wasm")),
  );
  const hashes = modules.map((module) =>
    createHash("sha256").update(module).digest("hex"),
  );
  if (baseline.startsWith("packed-length/")) {
    const payloads = receipt.startsWith("hub-utfpayload-");
    const seeds = new Map([["ascii", "ASCII plain text "], ["bmp", "ÀＢ犬λ文ßœ"], ["supplementary", "hi🎶漢🎵!"]]);
    const inputs = new Map();
    if (payloads) for (const name of ["canada", "citm_catalog", "twitter"])
      inputs.set(name, readFileSync(resolve(corpus, "../../json-as/assembly/__benches__/payloads", name + ".min.json")));
    else for (const [kind, seed] of seeds)
      inputs.set(kind, Buffer.from(seed.repeat(Math.ceil(32768 / seed.length))));
    for (const r of rows) {
      const input = inputs.get(r.kind);
      if (!input) throw Error(receipt + " has unexpected input " + r.kind);
      inputs.delete(r.kind);
      const calls = payloads ? Math.ceil(33554432 / input.length) : 256;
      const ratios = r.samples.map(([a,b]) => a/b).sort((a,b) => a-b);
      if (r.units !== input.toString("utf8").length || r.direction !== "utf8-to-utf16" || r.callsPerRound !== calls ||
          r.arch !== (receipt.startsWith("arm64-") ? "arm64" : "x64") ||
          r.inputSha256 !== createHash("sha256").update(input).digest("hex") ||
          ratios.length !== 15 || ratios.some(x => !Number.isFinite(x) || x <= 0) || ratios[7] !== r.median ||
          ((receipt.includes("-utfbatch-") || payloads) && r.engine !== (receipt.includes("-bun-") ? "JavaScriptCore" : "V8")))
        throw Error(receipt + " has inconsistent UTF length measurements");
    }
    if (inputs.size) throw Error(receipt + " is missing UTF length measurements");
  }
  if (/^hub-(decimal|links)-/.test(receipt)) {
    const name = baseline.slice("models/".length).split("-")[0];
    const phases = new Set(["parse", "serialize"]);
    const payload = readFileSync(resolve(corpus, "../../json-as/assembly/__benches__/payloads", name + ".min.json"));
    for (const row of rows) {
      const ratios = row.samples.map(([a,b]) => a/b).sort((a,b) => a-b);
      if (!phases.delete(row.phase) || ratios.length !== 9 || ratios[4] !== row.median ||
          ratios.some(r => !Number.isFinite(r) || r <= 0) ||
          row.inputSha256 !== createHash("sha256").update(payload).digest("hex"))
        throw Error(receipt + " contains an invalid model measurement");
    }
    if (phases.size) throw Error(receipt + " is missing a phase");
  }
  if (/^hub-(documents|spaced)-/.test(receipt)) {
    const names = new Set(["canada.min.json","citm_catalog.min.json","twitter.min.json","poet.min.json"]);
    for (const row of rows) {
      if (!names.delete(row.name)) throw Error(receipt + " has an unexpected document");
      const input = Buffer.from(readFileSync(resolve(corpus, "../../json-as/assembly/__benches__/payloads", row.name), "utf8"), "utf16le");
      const ratios = row.samples.map(([a,b]) => a/b).sort((a,b) => a-b);
      if (ratios.length !== 9 || ratios[4] !== row.median || input.length !== row.inputBytes ||
          ratios.some(r => !Number.isFinite(r) || r <= 0) ||
          row.inputSha256 !== createHash("sha256").update(input).digest("hex"))
        throw Error(receipt + " contains an invalid document measurement");
    }
    if (names.size) throw Error(receipt + " is missing documents");
  }
  const equalityUtf = baseline.startsWith("vector-equality/utf-") || baseline.startsWith("specialization/encoder-");
  if (equalityUtf) {
    const seeds = new Set(["🎵🎶🌎🚀", "🎵🎶🌎🚀hello", "The quick brown fox jumps over the lazy dog. "]);
    for (const row of rows) {
      const input = Buffer.from(row.seed.repeat(1024),"utf16le");
      const ratios = row.samples.map(([a,b])=>a/b).sort((a,b)=>a-b);
      if (!seeds.delete(row.seed) || row.arch !== "x64" ||
          row.engine !== (receipt.includes("-bun-") ? "JavaScriptCore" : "V8") ||
          row.callsPerRound !== Math.ceil(8388608/input.length) ||
          row.inputSha256 !== createHash("sha256").update(input).digest("hex") ||
          ratios.length !== 9 || ratios[4] !== row.median || ratios.some(r=>!Number.isFinite(r) || r<=0))
        throw Error(receipt+" has invalid installed UTF encoder measurements");
    }
    if (seeds.size) throw Error(receipt+" is missing UTF inputs");
  }
  const scene = baseline.startsWith("horizontal-sum/scene-");
  if(scene){
    const widths=new Set(maps.keys());
    for(const row of rows){
      const map=maps.get(row.width);
      const ratios=row.samples.map(([a,b])=>a/b).sort((a,b)=>a-b);
      if(!widths.delete(row.width) || row.height!==map.height || row.inputSha256!==map.hash ||
        JSON.stringify(row.expected)!==JSON.stringify(map.expected) ||
        row.mapSha256!==createHash("sha256").update(mapBytes).digest("hex") ||
        row.arch!==(receipt.startsWith("hub-")?"x64":"arm64") ||
        row.engine!==(receipt.includes("-bun-")?"JavaScriptCore":"V8") ||
        row.calls!==Math.ceil(67108864/(row.width*row.height)) ||
        ratios.length!==9 || ratios[4]!==row.median || ratios.some(r=>!Number.isFinite(r)||r<=0))
        throw Error(receipt+" contains invalid raster measurements");
    }
    if(widths.size) throw Error(receipt+" is missing image sizes");
  }
  const scalarCrcStream = baseline.startsWith("flac/stream-");
  const equalityRecords = baseline.startsWith("zlib/app-") || scalarCrcStream || (baseline.startsWith("vector-equality/") && !equalityUtf) || (!scene && baseline.startsWith("horizontal-sum/"));
  const wordUtf = baseline.startsWith("utf-word-packing/");
  if (wordUtf || receipt.includes("-utf-pack-") || receipt.startsWith("hub-utf-ascii-")) {
    const directions = new Set();
    const decodeOnly = receipt.startsWith("hub-decodeload-");
    const docs = decodeOnly || /^hub-doc(?:simd|word)utf-/.test(receipt);
    const repeats = receipt.startsWith("hub-sizeutf-") ? Number(receipt.split("-")[3]) : 1024;
    for (const row of rows) {
      const seeds = docs ? ["canada","citm_catalog","twitter"] :
        ["The quick brown fox jumps over the lazy dog. ", "Здравствуй! 你好世界! 🎵🎶 Hello, mixed text. "];
      if (wordUtf && (!seeds.includes(row.seed) || typeof row.decode !== "boolean" || (decodeOnly && !row.decode)))
        throw Error(receipt + " contains an unexpected input");
      const text = docs ? readFileSync(resolve(corpus,"../../json-as/assembly/__benches__/payloads",row.seed+".min.json"),"utf8") : row.seed.repeat(repeats);
      const encoded = Buffer.from(text,row.decode ? "utf8" : "utf16le");
      const calls = docs ? Math.ceil(16777216 / encoded.length) : repeats === 1024 ? 128 : 32768 / repeats;
      if (wordUtf && (row.arch !== (receipt.startsWith("hub-") ? "x64" : "arm64") ||
          row.engine !== (receipt.includes("-bun-") ? "JavaScriptCore" : "V8") || row.callsPerRound !== calls))
        throw Error(receipt + " has unexpected UTF word packing settings");
      const ratios = row.samples.map(([a, b]) => a / b).sort((a,b) => a-b);
      if (ratios.length !== 9 || ratios[4] !== row.median ||
          ratios.some(r => !Number.isFinite(r) || r <= 0) ||
          row.inputSha256 !== createHash("sha256").update(encoded).digest("hex"))
        throw Error(receipt + " contains an invalid conversion measurement");
      directions.add(String(row.decode) + "/" + row.seed);
    }
    if (rows.length !== (decodeOnly ? 3 : docs ? 6 : 4) || directions.size !== rows.length) throw Error(receipt + " is missing conversions");
  }
  const specializedModel = receipt.startsWith("hub-specialize-") && !equalityUtf;
  if (specializedModel) {
    const model = receipt.split("-")[3];
    const payload = readFileSync(resolve(corpus,"../../json-as/assembly/__benches__/payloads",model+".min.json"));
    const calls = Math.max(2,Math.min(32,Math.ceil(4194304/(payload.toString("utf8").length*2))));
    if(rows.some(row => row.arch !== "x64" || row.engine !== (receipt.includes("-bun-") ? "JavaScriptCore" : "V8") ||
      row.inputSha256 !== createHash("sha256").update(payload).digest("hex") || row.calls !== calls))
      throw Error(receipt+" has incorrect whole-model settings");
  }
  if (specializedModel || receipt.startsWith("hub-string-entry-")) {
    const phases = new Set(["parse", "serialize"]);
    for (const row of rows) {
      const ratios = row.samples.map(([a, b]) => a / b).sort((a, b) => a - b);
      if (!phases.delete(row.phase) || ratios.length !== 9 || ratios[4] !== row.median ||
          ratios.some(r => !Number.isFinite(r) || r <= 0))
        throw Error(receipt + " contains an invalid full model measurement");
    }
    if (phases.size) throw Error(receipt + " is missing a full model phase");
  }
  if (/^hub-indexed-(?:guard|bulk)-/.test(receipt)) {
    const expected = new Set([64, 256, 4096, 65536].flatMap(length =>
      ["copy", "clear", "fill"].map(name => name + "/" + length)));
    for (const row of rows) {
      const ratios = row.samples.map(([a, b]) => a / b).sort((a, b) => a - b);
      if (!expected.delete(row.name + "/" + row.length) || ratios.length !== 11 ||
          ratios.some(r => !Number.isFinite(r) || r <= 0) || ratios[5] !== row.median)
        throw Error(receipt + " contains an invalid indexed-loop measurement");
    }
    if (expected.size) throw Error(receipt + " is missing indexed-loop measurements");
  }
  const sparseLocal = /^(hub|arm64)-sparselocal-/.test(receipt);
  const sparseCounts = /^hub-sparse(?:direct|blocks)?-(?:node|bun)-/.test(receipt);
  const packedCohort = sparseLocal || sparseCounts || /^hub-(?:packedcohort|ctorcohort|inlinecohort|maskcohort)-/.test(receipt);
  const chachaAssignments = /^arm64-chacha20-(assignments|reuse)-/.test(receipt);
  if (chachaAssignments || packedCohort || equalityRecords || baseline.startsWith("q15/") || baseline.startsWith("endian/") || baseline.startsWith("compact-backedge/") || baseline.startsWith("word-popcount/") || baseline.startsWith("bit-select/") || baseline.startsWith("xxhash64/") || receipt.startsWith("hub-finalizers-") || receipt.startsWith("hub-chacha20-")) {
    const document = receipt.startsWith("hub-appswizzle-canada-") ? "canada" : "twitter";
    const payload = readFileSync(resolve(corpus, "../../json-as/assembly/__benches__/payloads", document + ".min.json"));
    const hash = createHash("sha256").update(payload).digest("hex");
    const sizedHash = receipt.startsWith("hub-xxhsize-");
    const portable = receipt.startsWith("arm64-xxh64-");
    const cursorSize = receipt.startsWith("hub-cursorsize-");
    const permSize = /^hub-perm(size|tail)-/.test(receipt);
    const length = scalarCrcStream || permSize || cursorSize || portable || sizedHash || receipt.startsWith("hub-median-") ? Number(receipt.split("-")[3]) : 65536;
    const roundBytes = chachaAssignments ? 1048576 : sparseLocal || receipt.startsWith("hub-sparseblocks-") ? 4194304 : sparseCounts ? 2097152 : packedCohort ? 1048576 : equalityRecords ? 33554432 : permSize ? (length < 1024 ? 8388608 : 67108864) : cursorSize ? (length === 64 ? 8388608 : 67108864) : receipt.startsWith("hub-chacha20-") ? 33554432 : portable ? 67108864 : sizedHash && length <= 256 ? 8388608 : 134217728;
    const arm = receipt.startsWith("arm64-");
    if (rows.some(r => r.arch !== (arm ? "arm64" : "x64") || r.inputSha256 !== hash || r.length !== length ||
        r.callsPerRound !== roundBytes / length || r.engine !== (receipt.includes("-bun-") ? "JavaScriptCore" : "V8")))
      throw Error(receipt + " has unexpected benchmark settings");
  }
  if (receipt.startsWith("hub-flags-") || receipt.startsWith("hub-managed-final-") || receipt.startsWith("hub-clamp-") || receipt.startsWith("hub-magnitude-")) {
    const input = readFileSync(resolve(corpus, "frame-blend/plain.ts"));
    const hash = createHash("sha256").update(input).digest("hex");
    if (rows.some(row => row.inputSha256 !== hash)) throw Error(receipt + " payload differs");
  }
  const fullCohort = packedCohort || [baseline, candidate].every((name) =>
    /^(index-|scheduled-|relative-pointers\/cohort-)/.test(name),
  );
  const experiment = [baseline, candidate].every(name =>
    /^(?:q15|endian|compact-backedge|word-popcount|chacha20|alu-mix|float-mix|relative-pointers|bit-select|xxhash64|lane-magnitude|lane-clamp|managed-records|flag-counts|record-copy|byte-permutations|frame-difference|saturating-mix|erasure(?:-bytes|-lanes|-swar)?)\//.test(name),
  );
  if (fullCohort || experiment || equalityRecords) {
    const names = WebAssembly.Module.exports(new WebAssembly.Module(modules[0]))
      .filter((item) => item.kind === "function" && !item.name.startsWith("__"))
      .map((item) => item.name);
    const observed = new Set(rows.map((row) => row.name));
    if (
      (fullCohort && names.length !== 24) ||
      !names.length ||
      rows.length !== names.length ||
      !names.every((name) => observed.has(name))
    ) {
      throw Error(
        receipt + " must contain one measurement for each benchmark export",
      );
    }
    for (const row of rows) {
      const ratios = row.samples.map(([a, b]) => a / b).sort((a, b) => a - b);
      if (
        ratios.length !== 9 ||
        !ratios.every((ratio) => Number.isFinite(ratio) && ratio > 0) ||
        ratios[4] !== row.median
      ) {
        throw Error(
          receipt + " has inconsistent paired samples for " + row.name,
        );
      }
    }
  }
  if (
    !rows.every(
      (row) =>
        row.moduleSha256.length === 2 &&
        hashes.every((h, i) => h === row.moduleSha256[i]),
    )
  ) {
    console.error(receipt + " differs from the rebuilt modules", hashes);
    process.exitCode = 1;
  } else {
    console.log(
      receipt + " matched both rebuilt modules in all " + rows.length + " rows",
    );
  }
}

for (const [file, modules] of [
  ["hub-v8-native-instructions", ["alu-mix/auto-packed-1", "float-mix/12", "erasure-lanes/v8"]],
  ["hub-endian-decode-code", [...["plain","auto","swar","last"].map(key=>"endian/"+key), ...[0,1,2].map(key=>"utf-word-packing/prefix-"+key)]],
  ["hub-reduction-native", ["scene-plain","scene-auto","scene-direct","lanes-plain","lanes-auto"].map(n=>"horizontal-sum/"+n)],
  ["hub-word-swizzle-code", ["endian/swizzle"]],
  ["hub-weighted-code", ["auto", "hand", "mixed", "pairs"].map(mode => "zlib/encode-" + mode)],
  ["hub-xxh64-code", ["simd", "mixed", "gp", "auto"].map(mode => "xxhash64/hash-" + mode)],
  ["hub-masked-extrema-code", ["bit-select/0", "bit-select/1", "bit-select/plain", "bit-select/auto"]],
]) {
  const listing = JSON.parse(readFileSync(resolve(corpus, "results", file + ".json"), "utf8"));
  for (const name of modules) {
    const record = listing.modules.find(m => [name+".wasm","build/corpora/"+name+".wasm"].includes(m.path));
    const wasm = readFileSync(resolve(build, name + ".wasm"));
    if (record?.sha256 !== createHash("sha256").update(wasm).digest("hex"))
      throw Error("Native instruction listing differs from rebuilt " + name);
  }
}

for (const engine of ["node", "bun"]) for (const base of ["native", "hand"]) for (const profile of ["default", "x64"]) {
  for (const [suite, variant] of [["individual", profile + "-before-fold"], ["standalone", profile]]) {
    const file = "hub-" + suite + "-" + engine + "-" + base + "-" + profile + ".jsonl";
    execFileSync(process.execPath, ["corpora/loop-constants/individual.mjs", "verify", base, variant, resolve(corpus, "results", file)], {cwd: resolve(corpus, ".."), stdio:"inherit"});
    console.log(file + " matched all 24 separately compiled module pairs and sample medians");
  }
}
for(const host of ["hub","arm64"]) for(const [series,engines,baseNames,variant] of [
  ["cursorstand",["node","bun"],["current-portable","hand"],"cursor"],
  ["jscstand",["bun"],["cursor","hand","current-portable"],"jsc-streams"],
]) for(const engine of engines) for(const base of baseNames) for(const order of ["forward","reverse"]){
  const file=[host,series,engine,base,order].join("-")+".jsonl";
  const modules=order==="forward"?[base,variant]:[variant,base];
  execFileSync(process.execPath,["corpora/compact-backedge/individual.mjs","verify",...modules,resolve(corpus,"results",file)], {cwd:resolve(corpus,".."),stdio:"inherit"});
  console.log(file+" matched all six separately compiled program pairs");
}
const registers = JSON.parse(readFileSync(resolve(corpus, "results/hub-loop-registers.json"), "utf8"));
for (const name of ["index-x64", "index-current-x64"]) {
  const hash = createHash("sha256").update(readFileSync(resolve(build, name + ".wasm"))).digest("hex");
  if (registers.modules.find(m => m.path === "build/corpora/" + name + ".wasm")?.sha256 !== hash)
    throw Error("Native CSV loop listing differs from rebuilt " + name);
}

for (const engine of ["node", "bun"]) for (const base of ["native", "hand"]) {
  const file = "hub-standalone-streams-" + engine + "-" + base + ".jsonl";
  execFileSync(process.execPath, ["corpora/loop-constants/individual.mjs", "verify", base, "streams",
    resolve(corpus, "results", file)], {cwd: resolve(corpus, ".."), stdio:"inherit"});
}

const model = JSON.parse(readFileSync(resolve(corpus, "results/hub-zen4-loop-model.json"), "utf8"));
for (const gp of [0, 2, 4]) {
  const module = "packed-" + gp + ".wasm";
  const hash = createHash("sha256").update(readFileSync(resolve(build, "alu-mix", module))).digest("hex");
  for (const name of ["fourFieldDoubles", "fieldDouble", "countByteBits"]) {
    const rows = model.rows.filter(row => row.module === module && row.function === name);
    if (rows.length !== 1 || rows[0].moduleSha256 !== hash ||
        createHash("sha256").update(Buffer.from(rows[0].loopBytes, "hex")).digest("hex") !== rows[0].loopSha256)
      throw Error("Zen 4 model differs from rebuilt " + module + " for " + name);
  }
}

const presentCode = JSON.parse(readFileSync(resolve(corpus, "results/hub-present-code.json"), "utf8"));
for (const variant of ["plain", "default", "shuffle", "hand-shuffle"]) {
  const file = "nibble-gates/cipher-" + variant + ".wasm";
  const module = presentCode.modules.find(m => m.path === "build/corpora/" + file);
  if (module?.sha256 !== createHash("sha256").update(readFileSync(resolve(build, file))).digest("hex"))
    throw Error("Native PRESENT listing differs from rebuilt " + file);
}

for (const host of ["hub-balanced-node", "hub-balanced-bun", "arm64-balanced-node"])
  for (const variant of host.startsWith("arm64") ? ["plain", "separate-4"] : ["plain", "separate-4", "relative-4"]) {
    const receipt = host + "-" + variant + ".jsonl";
    execFileSync(process.execPath, ["corpora/relative-pointers/compare.mjs",
      resolve(build, "relative-pointers/plain.wasm"), resolve(build, "relative-pointers/" + variant + ".wasm"),
      resolve(corpus, "results", receipt), "--verify"], {cwd: resolve(corpus, ".."), stdio: "inherit"});
  }

const ownedProfiles = readFileSync(resolve(corpus, "results/hub-owned-profiles.jsonl"), "utf8")
  .trim().split("\n").map(line => JSON.parse(line));
if (ownedProfiles.length !== 6) throw Error("Expected six owned-model profiles");
for (const name of ["canada", "citm_catalog", "twitter"]) {
  const path = resolve(build, "models", name + "-sample-x64");
  const wat = readFileSync(path + ".wat", "utf8");
  const hash = bytes => createHash("sha256").update(bytes).digest("hex");
  const inputHash = hash(readFileSync(resolve(corpus, "../../json-as/assembly/__benches__/payloads", name + ".min.json")));
  const moduleHash = hash(readFileSync(path + ".wasm"));
  const functions = [...wat.matchAll(/^ \(import .*?\(func \$([^ ()\n]+)/gm),
    ...wat.matchAll(/^ \(func \$([^ ()\n]+)/gm)].map(match => match[1]);
  for (const phase of ["parse", "serialize"]) {
    const row = ownedProfiles.find(r => r.inputSha256 === inputHash && r.phase === phase);
    if (!row || row.moduleSha256 !== moduleHash || row.watSha256 !== hash(wat) ||
        !row.wasmFunctions.length || row.wasmFunctions.some(f => functions[f.index] !== f.name ||
          !Number.isSafeInteger(f.samples) || f.samples <= 0) ||
        row.wasmFunctions.reduce((sum, f) => sum + f.samples, 0) > row.samples)
      throw Error("Owned-model profile differs from " + name + " " + phase);
  }
}

for (const [host, ...options] of [["hub"], ["arm64"], ["hub", "jsc"], ["arm64", "jsc"]]) {
  execFileSync(process.execPath, [
    "corpora/loop-constants/current-report.mjs",
    "../json-as/assembly/__benches__/payloads/twitter.min.json",
    "corpora/results", host, ...options,
  ], { cwd: resolve(corpus, "..") });
}
execFileSync(process.execPath, ["corpora/alu-mix/check-attribution.mjs"], {
  cwd: resolve(corpus, ".."), stdio: "inherit",
});

execFileSync(process.execPath, ["corpora/flac/verify.mjs","hub","auto","slice-4","slice-8","fold","rule","striped-1","parallel","swar","permute","packed","reused","inlined"], { cwd: resolve(corpus,".."), stdio:"inherit" });
execFileSync(process.execPath, ["corpora/flac/verify.mjs","arm64","auto","rule","striped-1","parallel"], { cwd: resolve(corpus,".."), stdio:"inherit" });
