import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  ASTBuilder, BlockStatement, FunctionDeclaration, Parser, Source, SourceKind, Tokenizer,
} from "assemblyscript/dist/assemblyscript.js";

const table = Buffer.alloc(512);
for (let index = 0; index < 256; ++index) {
  let crc = index << 8;
  for (let bit = 0; bit < 8; ++bit) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x8005 : 0)) & 65535;
  table.writeUInt16LE(crc, index * 2);
}
const checks = [];
for (let offset = 0; offset < table.length; offset += 16) {
  const bytes = [...table.subarray(offset, offset + 16)];
  checks.push(`  mismatch = v128.or(mismatch, v128.xor(v128.load(crcTable, ${offset}), i8x16(${bytes.map(byte => byte << 24 >> 24).join(", ")})));`);
}
const check = `
function knownCrcTable(): bool {
  let mismatch = i8x16.splat(0);
${checks.join("\n")}
  return !v128.any_true(mismatch);
}
`;
const memoryLimit = `    const limit = u64(memory.size()) << 16;
`;
const ends = `    const inputEnd = u64(p) + u64(n) * 2;
    const outputEnd = u64(dst) + 53 + u64(n) * 2;
    const tableEnd = u64(crcTable) + 512;
`;
const spans = memoryLimit + ends;
const validSpans = `inputEnd <= limit && outputEnd <= limit && tableEnd <= limit &&
        (inputEnd <= dst || outputEnd <= p) &&
        (inputEnd <= crcTable || tableEnd <= p) &&
        (outputEnd <= crcTable || tableEnd <= dst)`;
const oddSample = "(load<u64>(p) & 0x0001000100010001) != 0";
const canCopy = validSpans + " &&\n        " + oddSample;
const writeFrame = `        store<u8>(frame + 8, 2);
        const start = frame + 9;
        const seed = frameChecksum(frame, start);
        const end = start + usize(n) * 2;
        store<u16>(end, bswap<u16>(copyCrc16(p, start, n, seed, crcTable)));
        return u32(end + 2 - dst);
`;
export const flacCopyPrefix = `  if (n >= 256) {
${spans}    if (${canCopy}) {
      if (!initialized) frameChecksum(frame, frame);
      if (knownCrcTable()) {
${writeFrame}      }
    }
  }
`;

export const flacCrcTableCheck = check;

// The fast path hoists table initialization and replaces the complete
// no-wasted-bits subframe. Require the known bodies and declarations
// together, including the table storage and its initialization.
const encoders = new Set([
  "bfd7081259a78fb2fd2530edbaacef851243f97d502bd3c70c898bd03f40857b",
  "73e2d0ff7a4a274ee7252c01b9cc31f8a8fad146b4444ca6a26e57fe93ecb5c8",
]);

export function fuseFlacCopyCrc(parser: Parser, schedule: "1" | "words" | "late" | "split" | "entry"): string[] {
  const outlined: string[] = [];
  for (const source of parser.sources) {
    if (!source.text.includes("frameChecksum") || !source.text.includes("wastedBits") ||
        !encoders.has(createHash("sha256").update(ASTBuilder.build(source)).digest("hex"))) continue;
    const encode = source.statements.find(
      stmt => stmt instanceof FunctionDeclaration && stmt.name.text === "encode",
    );
    if (!(encode instanceof FunctionDeclaration) || !(encode.body instanceof BlockStatement)) continue;
    const before = encode.body.statements.findIndex(stmt => ASTBuilder.build(stmt).includes("= subframe("));
    if (before < 0) continue;
    const split = schedule === "split";
    const entry = schedule === "entry";
    const outlinedCopy = split || entry;
    const path = outlinedCopy || schedule === "words" ? "crc-copy-words.ts" : "crc-copy.ts";
    const helper = readFileSync(new URL("../../assembly/v128/" + path, import.meta.url), "utf8")
      .replace("export function copyCrc16", "function copyCrc16");
    const dispatchText = schedule === "late" ? flacCopyPrefix.replace("copyCrc16(", "copyCrc16<bool>(") : flacCopyPrefix;
    const original = split ? ASTBuilder.build(encode).replace("export function encode", "function ordinaryFlacEncode") : "";
    const fused = outlinedCopy ? fusedEncoder(encode.body.statements.slice(0, before).map(stmt => ASTBuilder.build(stmt))) : "";
    const text = helper + flacCrcTableCheck + original + fused +
      (split ? splitDispatch : entry ? entryDispatch : "\nfunction dispatch(): void {\n" + dispatchText + "\n}");
    const tokens = new Tokenizer(new Source(SourceKind.User, source.normalizedPath, text));
    const previous = parser.currentSource;
    parser.currentSource = source;
    try {
      const helpers: FunctionDeclaration[] = [];
      for (;;) {
        const fn = parser.parseTopLevelStatement(tokens);
        if (!(fn instanceof FunctionDeclaration)) return outlined;
        if (fn.name.text === "dispatch") {
          if (!(fn.body instanceof BlockStatement)) return outlined;
          if (split) {
            encode.body = fn.body;
            outlined.push(source.internalPath + "/ordinaryFlacEncode");
          } else encode.body.statements.splice(entry ? 0 : before, 0, ...fn.body.statements);
          if (outlinedCopy) outlined.push(source.internalPath + "/fusedFlacEncode");
          source.statements.push(...helpers);
          break;
        }
        helpers.push(fn);
      }
    } finally {
      parser.currentSource = previous;
    }
  }
  return outlined;
}

function fusedEncoder(header: string[]): string {
  // The caller has checked the spans, low-bit probe, and mutable table.
  return `
function fusedFlacEncode(p: usize, n: u32, dst: usize): u32 {
  ${header.join(";\n  ")};
  if (!initialized) frameChecksum(frame, frame);
${writeFrame}}
`;
}

const splitDispatch = `
function dispatch(p: usize, n: u32, dst: usize): u32 {
  if (n >= 256 && n <= 65535) {
${spans}    if (${canCopy} && (!initialized || knownCrcTable())) {
      return fusedFlacEncode(p, n, dst);
    }
  }
  return ordinaryFlacEncode(p, n, dst);
}
`;

const entryDispatch = `
function dispatch(p: usize, n: u32, dst: usize): void {
  if (n >= 256 && n <= 65535) {
${memoryLimit}    if (u64(p) + 8 <= limit && ${oddSample}) {
${ends}      if (${validSpans} && (!initialized || knownCrcTable())) {
        return fusedFlacEncode(p, n, dst);
      }
    }
  }
}
`;
