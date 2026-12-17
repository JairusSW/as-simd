import { FieldAccessors } from "./field-copy.js";
import { inlineVectorFields } from "./vector-fields.js";
import { simdTarget, wordProfileEnabled, wordScratchMode } from "./target.js";
import {
  CallExpression,
  CommonFlags,
  Element,
  ExportStatement,
  Feature,
  FieldDeclaration,
  File,
  FunctionDeclaration,
  FunctionPrototype,
  Global,
  IdentifierExpression,
  ImportStatement,
  Node,
  Parser,
  Program,
  ReportMode,
  ReturnStatement,
  Source,
  SourceKind,
  Statement,
  Tokenizer,
  Type,
  VariableDeclaration,
  VariableStatement,
} from "assemblyscript/dist/assemblyscript.js";
import { libraryFiles, libraryPrefix } from "assemblyscript/asc";
import type { FloatMemoryMode } from "./float-words.js";
import { reuseLoopLoads } from "./reuse-load.js";
import { lowerWordExpressions } from "./word-expression.js";
import { lowerNativeIndexedStreams, type NativeIndexedProfile } from "./native-indexed-stream.js";
import { scheduleNativePrefixCarries, schedulePackedPrefixCarries, schedulePrefixCarries,
  type PackedPrefixProfile } from "./prefix-carry.js";
import { lowerImportedBuffers, lowerPackedBuffers } from "./packed-buffer.js";
import { lowerVectorMemory } from "./vector-memory.js";
import { lowerRelaxedBuiltins } from "./relaxed-simd.js";
import { lowerWordDotStreams } from "./word-dot-stream.js";
import { lowerWordBulkLoops, type WordBulkModes } from "./reverse-word-bulk.js";
import { simpleType, walk } from "./source-tree.js";
import path from "node:path";
import {
  computeVectorImportSpecifier,
  packageRootFromTransform,
} from "./imports.js";

const LANES = ["i8x16", "i16x8", "i32x4", "i64x2", "f32x4", "f64x2"] as const;
const VECTOR_NAMES = [
  ...LANES,
  "v64",
  "v128",
  "v256",
  "v512",
  "i8x32",
  "i16x16",
  "i32x8",
  "i64x4",
  "f32x8",
  "f64x4",
  "i8x64",
  "i16x32",
  "i32x16",
  "i64x8",
  "f32x16",
  "f64x8",
] as const;
type VectorName = (typeof VECTOR_NAMES)[number];

/** Inject into application and dependency sources, leaving compiler builtins intact. */
export function injectPortableVectors(
  parser: Parser,
  injectV128: boolean,
  baseDir: string,
  privateSimd: boolean,
  fuseWordStores: boolean,
  wordBulk: WordBulkModes = { reverse: false, patterns: false, forward: false },
  tuneByteDotScratch = false,
  countWordMaps: boolean | "private" = false,
  defaultPairwisePopcount = false,
  stereoWordStores: false | "all" | "halfwords" = false,
  floatMemory?: FloatMemoryMode,
  nativeIndexedStreams?: NativeIndexedProfile,
  wordPrefix?: PackedPrefixProfile,
  scalarMemory = false,
): { rewritten: number; automaticWordStores: boolean; fusedWordMaps: boolean; privateWordScratch: boolean;
  packedStoreScratch: boolean; sampledEquality: boolean } {
  if (parser.options?.hasFeature(Feature.Simd) &&
      !parser.options.hasFeature(Feature.RelaxedSimd) &&
      process.env["AS_SIMD_V128_FALLBACK"] !== "0") {
    const builtins = parser.sources.find(source => source.internalPath === libraryPrefix + "builtins");
    const engine = process.env["AS_SIMD_ENGINE"];
    const tunedDot = process.env["AS_SIMD_OPTIMIZE"] !== "0" && simdTarget() === "x64" &&
      parser.options.optimizeLevelHint >= 3 && parser.options.shrinkLevelHint === 0;
    const schedule = tunedDot && engine === "jsc" ? "halves"
      : tunedDot && (engine === "v8" || engine === "wago") ? "parity" : "portable";
    if (builtins) lowerRelaxedBuiltins(
      builtins, text => parseStatement(parser, text, builtins), schedule,
    );
  }
  let rewritten = 0;
  let automaticWordStores = false;
  let fusedWordMaps = false;
  let privateWordScratch = false;
  let packedStoreScratch = false;
  let sampledEquality = false;
  const sources = parser.sources.filter(
    (source) =>
      !(
        source.internalPath.startsWith(libraryPrefix) &&
        Object.hasOwn(
          libraryFiles,
          source.internalPath.slice(libraryPrefix.length),
        )
      ) && !isAsSimdSource(source.normalizedPath, baseDir),
  );
  const observableScratch = injectV128 &&
    sources.some(source => /\btake_hi\b/.test(source.text));
  const entry = sources.find(
    (source) => source.sourceKind === SourceKind.UserEntry,
  );
  const hasVectors =
    injectV128 &&
    sources.some((source) =>
      /\b(?:v128|i8x16|i16x8|i32x4|i64x2|f32x4|f64x2)\b/.test(source.text),
    );
  if (
    hasVectors &&
    entry &&
    process.env["AS_SIMD_LEGACY_ARRAY_READS"] !== "1"
  ) {
    const module = computeVectorImportSpecifier(
      entry.normalizedPath,
      baseDir,
    ).replace(/index$/, "v128/generic-memory");
    for (const source of parser.sources) {
      const sorting = source.internalPath === libraryPrefix + "util/sort";
      if (
        !sorting &&
        source.internalPath !== libraryPrefix + "array" &&
        source.internalPath !== libraryPrefix + "staticarray"
      )
        continue;
      const method = sorting ? "collectionValue" : "collectionLoad";
      const helper = "__as_simd_" + method;
      let changed = false;
      for (const statement of source.statements)
        walk(statement, (node, parent) => {
          if (
            node instanceof CallExpression &&
            node.expression instanceof IdentifierExpression &&
            node.expression.text === "load" &&
            (sorting || node.args.length === 1) &&
            node.typeArguments?.length === 1 &&
            simpleType(node.typeArguments[0], "T") &&
            !(sorting && parent instanceof CallExpression &&
              parent.expression instanceof IdentifierExpression && parent.expression.text === helper)
          ) {
            if (sorting) {
              // Keep the builtin's static offsets and alignment as written.
              // Normalize only the value handed to the generic sorter.
              node.args = [
                Node.createCallExpression(node.expression, node.typeArguments, node.args, node.range),
              ];
            }
            node.expression = Node.createIdentifierExpression(
              helper,
              node.expression.range,
            );
            changed = true;
          }
        });
      if (changed)
        source.statements.unshift(
          parseImport(
            parser,
            `import { ${method} as ${helper} } from "${module}";`,
            entry,
          ),
        );
    }
  }
  if (hasVectors && entry && parser.options?.bindingsHint) {
    const module = computeVectorImportSpecifier(entry.normalizedPath, baseDir)
      .replace(/index$/, "v128/generic-memory");
    entry.statements.unshift(parseImport(parser, `import "${module}";`, entry));
  }
  const globalTargets = new Set(parser.options?.globalAliases?.values());
  let linkedAlias = "__as_simd_linked_buffer";
  while (sources.some((s) => s.text.includes(linkedAlias))) linkedAlias += "_";
  const linked =
    hasVectors &&
    process.env["AS_SIMD_OPTIMIZE"] !== "0" &&
    process.env["AS_SIMD_LINKED_BUFFERS"] !== "0"
      ? lowerImportedBuffers(
          sources,
          parser.sources,
          linkedAlias,
          globalTargets,
        )
      : new Set<Source>();
  const prefixMode = process.env["AS_SIMD_PREFIX_CARRY"];
  const prefixEngine = process.env["AS_SIMD_ENGINE"];
  const tunedPrefix = simdTarget() === "arm64" &&
    (prefixEngine === "v8" || prefixEngine === "jsc" || prefixEngine === "wago") &&
    parser.options?.shrinkLevelHint === 0;
  const schedulePrefixes = !injectV128 && privateSimd && process.env["AS_SIMD_OPTIMIZE"] !== "0" &&
    (prefixMode === "1" || prefixMode === "mixed" || prefixMode === "vector" || (prefixMode === undefined && tunedPrefix)) &&
    (parser.options?.optimizeLevelHint ?? 0) >= 3;
  const nativeCarry = prefixMode === "mixed" || prefixMode === "vector" ? prefixMode :
    prefixMode === undefined && tunedPrefix && (prefixEngine === "v8" || prefixEngine === "jsc") ? prefixEngine : undefined;
  for (const source of sources) {
    if (schedulePrefixes && nativeCarry) scheduleNativePrefixCarries(source,
      parser.options?.globalAliases ?? undefined, nativeCarry, text => parseStatement(parser, text, source));
    if (schedulePrefixes) schedulePrefixCarries(source, parser.options?.globalAliases ?? undefined,
      process.env["AS_SIMD_PREFIX_CONTIGUOUS"] === "1", process.env["AS_SIMD_PREFIX_NORMALIZE"] !== "0");
    if (nativeIndexedStreams) lowerNativeIndexedStreams(source, nativeIndexedStreams, text => parseStatement(parser, text, source));
    const dependency = source.internalPath.startsWith(libraryPrefix);
    const declared = declaredNames(source);
    const needed = VECTOR_NAMES.filter(
      (name) =>
        (injectV128 ||
          (name !== "v128" && !LANES.some((lane) => lane === name))) &&
        !declared.has(name) &&
        new RegExp(`\\b${name}\\b`).test(source.text),
    );
    const optimizeArrays =
      privateSimd &&
      !declared.has("v128") &&
      simdTarget() === "x64" &&
      process.env["AS_SIMD_OPTIMIZE"] !== "0" &&
      process.env["AS_SIMD_PACKED_TRANSFERS"] !== "0" &&
      source.text.includes("StaticArray") &&
      source.text.includes("v128");
    const inspectMemory =
      hasVectors &&
      /\b(?:(?:load|store|sizeof|alignof)\s*<|(?:isVector|isManaged|isReference|popcnt)\s*[<(])/.test(
        source.text,
      );
    if (
      !needed.length &&
      !optimizeArrays &&
      !inspectMemory &&
      !linked.has(source)
    )
      continue;
    // Resolve the transform's own helpers from the application. A vector
    // dependency can carry an older nested as-simd in its node_modules.
    const importOwner = dependency && entry ? entry : source;
    const specifier = computeVectorImportSpecifier(
      importOwner.normalizedPath,
      baseDir,
    );
    if (wordPrefix && !observableScratch && needed.includes("v128")) {
      let laneAlias = "__as_simd_prefix_lanes";
      while (source.text.includes(laneAlias)) laneAlias += "_";
      if (schedulePackedPrefixCarries(source, parser.options?.globalAliases ?? undefined, wordPrefix, laneAlias,
        text => parseStatement(parser, text, source))) {
        const module = specifier.replace(/index$/, "v64/lanes");
        source.statements.unshift(parseImport(parser, `import * as ${laneAlias} from "${module}";`, importOwner));
      }
    }
    if ((wordBulk.reverse || wordBulk.patterns || wordBulk.forward || wordBulk.checksum) && needed.includes("v128")) {
      let alias = "__as_simd_reverse_bulk";
      while (source.text.includes(alias)) alias += "_";
      // Only the byte fills and copies need to publish a saved high word.
      if (lowerWordBulkLoops(source, alias, text => parseStatement(parser, text, source),
        needed, wordBulk, parser.options?.globalAliases?.keys())) {
        source.statements.unshift(parseImport(parser,
          `import * as ${alias} from "${specifier.replace(/index$/, "v128/word-memory")}";`, importOwner));
      }
    }
    if (linked.has(source)) {
      const module = specifier.replace(/index$/, "v128/packed-buffer");
      source.statements.unshift(
        parseImport(
          parser,
          `import { PackedVectorBuffer as ${linkedAlias} } from "${module}";`,
          importOwner,
        ),
      );
    }
    if (inspectMemory || needed.includes("v128")) {
      let alias = "__as_simd_memory";
      while (source.text.includes(alias)) alias += "_";
      if (lowerVectorMemory(source, needed.includes("v128"), alias)) {
        const module = specifier.replace(/index$/, "v128/generic-memory");
        source.statements.unshift(
          parseImport(
            parser,
            `import * as ${alias} from "${module}";`,
            importOwner,
          ),
        );
      }
    }
    const dotMode = process.env["AS_SIMD_WORD_DOT_STREAMS"];
    const dotSchedule = dotMode === undefined || dotMode === "1"
      ? simdTarget() === "x64" && process.env["AS_SIMD_ENGINE"] === "jsc" ? "jsc-x64" : "scalar"
      : dotMode;
    if (scalarMemory && !observableScratch && !parser.options?.globalAliases?.size &&
        (parser.options?.optimizeLevelHint ?? 0) >= 3 && parser.options?.shrinkLevelHint === 0 &&
        (dotSchedule === "packed" || dotSchedule === "center" || dotSchedule === "scalar" || dotSchedule === "jsc-x64") &&
        needed.includes("v128") && /\bshuffle\b/.test(source.text) &&
        /\b(?:dot|dot_i16x8_s|extadd_pairwise(?:_i16x8_[su])?)\b/.test(source.text)) {
      let alias = "__as_simd_byte_dot";
      while (source.text.includes(alias)) alias += "_";
      if (lowerWordDotStreams(source, alias, dotSchedule, text => parseStatement(parser, text, source))) {
        const module = specifier.replace(/index$/, "v128/word-memory");
        source.statements.unshift(parseImport(parser, `import * as ${alias} from "${module}";`, importOwner));
      }
    }
    if (
      needed.includes("v128") &&
      (wordProfileEnabled("AS_SIMD_WORD_VALUES") || /\b(?:store|bitmask|all_true|any_true|(?:extract|replace)_lane(?:_[us])?|(?:load|store)(?:8|16|32|64)?_lane)\b/.test(source.text) ||
        (wordProfileEnabled("AS_SIMD_WORD_SHUFFLE_VALUES") && /\bshuffle\b/.test(source.text))) &&
      process.env["AS_SIMD_OPTIMIZE"] !== "0" &&
      process.env["AS_SIMD_WORD_EXPRESSIONS"] !== "0"
    ) {
      let alias = "__as_simd_words";
      while (source.text.includes(alias)) alias += "_";
      const speedBuild = (parser.options?.optimizeLevelHint ?? 0) >= 3 &&
        parser.options?.shrinkLevelHint === 0;
      const mode = process.env["AS_SIMD_INLINE_WORDS"] ??
        (wordScratchMode(speedBuild) === "private" ? "1" : undefined);
      const target = simdTarget();
      const engine = process.env["AS_SIMD_ENGINE"];
      const speedProfile = target === "x64" && speedBuild;
      const inline = mode === "1" ? "all" : mode === "masks" || (speedProfile && mode !== "0") ? "masks" : false;
      const factorCounts = target === "arm64" && (engine === "v8" || engine === "jsc" || engine === "wago");
      const intervalMode = engine === "wago" ? "factored-wrap" : "factored-xor";
      const counts = process.env["AS_SIMD_WORD_BYTE_COUNTS"] ?? (!speedBuild ? "0" : factorCounts ? intervalMode : "direct");
      const lowered = lowerWordExpressions(source, alias, needed, inline, counts, speedBuild,
        (text) => parseStatement(parser, text, source), fuseWordStores, tuneByteDotScratch, countWordMaps,
        defaultPairwisePopcount, stereoWordStores, observableScratch, floatMemory, parser.options?.globalAliases ?? undefined,
        wordBulk.equalInputs, scalarMemory);
      const { helpers } = lowered;
      automaticWordStores ||= lowered.automaticWordStores;
      fusedWordMaps ||= lowered.fusedWordMaps;
      privateWordScratch ||= lowered.privateWordScratch;
      packedStoreScratch ||= lowered.packedStoreScratch;
      sampledEquality ||= lowered.sampledEquality;
      if (helpers.length) {
        if (process.env["AS_SIMD_REUSE_LOADS"] !== "0")
          reuseLoopLoads(source, alias, helpers.length, (text) =>
            parseStatement(parser, text, source),
          );
        const module = specifier.replace(/index$/, "v128/word-memory");
        source.statements.unshift(
          parseImport(
            parser,
            `import * as ${alias} from "${module}";`,
            importOwner,
          ),
        );
        for (const helper of helpers)
          source.statements.push(parseStatement(parser, helper, source));
      }
    }
    if (optimizeArrays) {
      let alias = "__as_simd_native_records";
      while (source.text.includes(alias)) alias += "_";
      if (lowerPackedBuffers(source, alias, globalTargets, true)) {
        const module = specifier.replace(/index$/, "v128/native-records");
        source.statements.unshift(
          parseImport(
            parser,
            `import * as ${alias} from "${module}";`,
            importOwner,
          ),
        );
      }
    }
    if (!needed.length) continue;
    if (needed.includes("v128") && source.text.includes("StaticArray")) {
      let alias = "__as_simd_PackedVectorBuffer";
      while (source.text.includes(alias)) alias += "_";
      const rawEntry = source === entry && !parser.options?.bindingsHint && !parser.options?.globalAliases?.has("idof") &&
        sources.filter(s => s.sourceKind === SourceKind.UserEntry).length === 1 &&
        !parser.sources.some(s => s !== entry && s.statements.some(stmt =>
          (stmt instanceof ImportStatement || stmt instanceof ExportStatement) &&
            (stmt.internalPath === entry.internalPath ||
             stmt.internalPath + "/index" === entry.internalPath)));
      if (lowerPackedBuffers(source, alias, globalTargets, false, rawEntry ? () => {
        const options = parser.options!;
        (options.globalAliases ??= new Map()).set("__AS_SIMD_RAW_VECTOR_ARRAY_ID", "1");
      } : undefined)) {
        const module = specifier.replace(/index$/, "v128/packed-buffer");
        source.statements.unshift(
          parseImport(
            parser,
            `import { PackedVectorBuffer as ${alias} } from "${module}";`,
            importOwner,
          ),
        );
      }
    }
    source.statements.unshift(
      parseImport(
        parser,
        `import { ${needed.join(", ")} } from "${specifier}";`,
        importOwner,
      ),
    );
    rewritten++;
  }
  return { rewritten, automaticWordStores, fusedWordMaps, privateWordScratch, packedStoreScratch, sampledEquality };
}

function returnsVectorArray(program: Program, type: Type | null, defaults: Map<Element, string>): boolean {
  let cls = type?.getClass();
  while (cls && (cls.prototype === program.staticArrayPrototype || cls.prototype === program.arrayPrototype)) {
    const item = cls.typeArguments?.[0];
    if (!item) return false;
    cls = item.getClass();
    if (cls && defaults.has(cls.prototype)) return !item.isNullableReference;
  }
  return false;
}

/** Generated bindings lift array elements directly, bypassing collectionLoad. */
function normalizeBindingReturns(program: Program, defaults: Map<Element, string>, helper: string): void {
  const seen = new Set<FunctionPrototype>();
  for (const entry of program.filesByName.values()) {
    if (entry.source.sourceKind !== SourceKind.UserEntry) continue;
    const files = new Set<File>([entry]);
    for (const file of files) {
      for (const other of file.exportsStar ?? []) files.add(other);
      for (const name of file.exports?.keys() ?? []) {
        const fn = entry.lookupExport(name);
        if (!(fn instanceof FunctionPrototype) || seen.has(fn) || !fn.bodyNode || fn.typeParameterNodes?.length) continue;
        seen.add(fn);
        const annotation = fn.functionTypeNode.returnType;
        const type = program.resolver.resolveType(annotation, null, fn.parent, null, ReportMode.Swallow);
        if (!returnsVectorArray(program, type, defaults)) continue;
        const nested = new Set<Node>();
        walk(fn.bodyNode, (node, parent) => {
          if (node instanceof FunctionDeclaration || (parent && nested.has(parent))) nested.add(node);
          else if (node instanceof ReturnStatement && node.value) {
            node.value = Node.createCallExpression(Node.createIdentifierExpression(helper, node.range),
              [annotation], [node.value], node.range);
          }
        });
      }
    }
  }
}

/** Initialize zero-valued vector storage using the resolved AssemblyScript
 * type, including imported aliases and inherited generic fields. */
export function initializeVectorDefaults(program: Program, baseDir: string, accessors: FieldAccessors): void {
  const defaults = new Map<Element, string>();
  for (const file of program.filesByName.values()) {
    const path = file.source.normalizedPath;
    if (!path.endsWith("/v128/value.ts") || !isAsSimdSource(path, baseDir)) continue;
    const prefix = file.source.internalPath;
    const vector = program.lookup(prefix + "/V128Fallback");
    const zero = program.lookup(prefix + "/zeroVector");
    if (vector && zero) defaults.set(vector, zero.internalName);
  }
  if (!defaults.size) return;
  if (program.options.bindingsHint) {
    for (const file of program.filesByName.values()) {
      const path = file.source.normalizedPath;
      if (path.endsWith("/v128/generic-memory.ts") && isAsSimdSource(path, baseDir)) {
        const helper = file.lookupExport("bindingVectors");
        if (helper) normalizeBindingReturns(program, defaults, helper.internalName);
        break;
      }
    }
  }
  inlineVectorFields(program, defaults, accessors);
  // Instance fields acquire their concrete type when asc binds the class.
  const resolve = program.resolver.resolveProperty;
  program.resolver.resolveProperty = function (bound, mode) {
    const property = resolve.call(this, bound, mode);
    const field = bound.fieldDeclaration;
    if (!property || !field || field.initializer || field.parameterIndex >= 0 ||
        property.type.isNullableReference) return property;
    const type = property.type.getClass();
    const zero = type && defaults.get(type.prototype);
    if (!zero) return property;
    const initializer = Node.createIdentifierExpression(zero, field.range);
    bound.fieldDeclaration = Node.createFieldDeclaration(
      field.name, field.decorators, field.flags, field.type, initializer, field.range);
    if (field.flags & CommonFlags.Readonly) {
      // The original declaration permits assignments inside the constructor.
      property.flags |= CommonFlags.DefinitelyAssigned;
    } else {
      property.declaration = bound.fieldDeclaration;
    }
    return property;
  };
  // Resolving a global annotation can instantiate a generic record. Its
  // properties must already use the specialized vector defaults.
  // Globals include static fields. Resolve their annotations in the declaring
  // scope so imports, namespace qualification and type aliases follow asc.
  for (const global of program.elementsByName.values()) {
    if (!(global instanceof Global)) continue;
    const decl = global.declaration;
    if (!(decl instanceof VariableDeclaration || decl instanceof FieldDeclaration) ||
        !decl.type || decl.initializer ||
        decl.flags & (CommonFlags.Ambient | CommonFlags.Declare | CommonFlags.Abstract)) continue;
    const type = program.resolver.resolveType(decl.type, null, global.parent, null, ReportMode.Swallow);
    const cls = type && !type.isNullableReference && type.getClass();
    const zero = cls && defaults.get(cls.prototype);
    if (zero) decl.initializer = Node.createIdentifierExpression(zero, decl.range);
  }

}

function isAsSimdSource(sourcePath: string, baseDir: string): boolean {
  const normalized = sourcePath.replaceAll("\\", "/");
  return (
    path
      .resolve(baseDir, normalized)
      .startsWith(
        path.join(packageRootFromTransform(), "assembly") + path.sep,
      ) ||
    normalized.includes("/node_modules/as-simd/assembly/") ||
    normalized.startsWith("~lib/as-simd/assembly/")
  );
}

function declaredNames(source: Source): Set<VectorName> {
  const declared = new Set<VectorName>();
  for (const statement of source.statements) {
    const named = statement as unknown as { name?: { text?: string } };
    if (VECTOR_NAMES.includes(named.name?.text as VectorName))
      declared.add(named.name!.text as VectorName);
    if (statement instanceof VariableStatement) {
      for (const declaration of statement.declarations) {
        if (VECTOR_NAMES.includes(declaration.name.text as VectorName))
          declared.add(declaration.name.text as VectorName);
      }
    } else if (statement instanceof ImportStatement) {
      if (VECTOR_NAMES.includes(statement.namespaceName?.text as VectorName))
        declared.add(statement.namespaceName!.text as VectorName);
      for (const declaration of statement.declarations ?? []) {
        if (VECTOR_NAMES.includes(declaration.name.text as VectorName))
          declared.add(declaration.name.text as VectorName);
      }
    }
  }
  return declared;
}

function parseImport(
  parser: Parser,
  text: string,
  owner: Source,
): ImportStatement {
  const statement = parseStatement(parser, text, owner);
  if (!(statement instanceof ImportStatement))
    throw new Error("failed to construct portable vector import");
  return statement;
}

function parseStatement(
  parser: Parser,
  text: string,
  owner: Source,
): Statement {
  const synthetic = new Source(SourceKind.User, owner.normalizedPath, text);
  const previous = parser.currentSource;
  parser.currentSource = owner;
  const statement = parser.parseTopLevelStatement(new Tokenizer(synthetic));
  parser.currentSource = previous;
  if (!statement) throw new Error("invalid generated vector statement");
  return statement;
}
