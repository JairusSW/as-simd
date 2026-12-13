import { BlockStatement, FunctionDeclaration, Parser, Source, SourceKind, Tokenizer, WhileStatement }
  from "assemblyscript/dist/assemblyscript.js";

function tables(): { packed: number[]; expected: number[] } {
  const packed: number[] = [];
  const expected: number[] = [];
  for (let mask = 0; mask < 256; ++mask) {
    const row: number[] = [];
    const oldRow: number[] = [];
    let firstWidth = 0;
    for (let lane = 0; lane < 8; ++lane) {
      const ascii = (mask & (1 << lane)) !== 0;
      row.push(2 * lane);
      if (!ascii) row.push(2 * lane + 1);
      if (lane < 4) {
        if (ascii) oldRow.push(4 * lane);
        else oldRow.push(4 * lane + 3, 4 * lane + 1);
        if (lane === 3) firstWidth = oldRow.length;
      }
    }
    packed.push(...row, ...Array(16 - row.length).fill(128), row.length, firstWidth, ...Array(14).fill(0));
    if (mask < 16)
      expected.push(oldRow.length, ...oldRow, ...Array(16 - oldRow.length).fill(128), ...Array(15).fill(0));
  }
  return { packed, expected };
}

/** Compact eight short UTF-16 lanes in one shuffle rather than two. */
export function scheduleUtfTwoBytePack(
  parser: Parser, owner: Source, encoder: BlockStatement, loop: WhileStatement, body: BlockStatement, index: number,
): boolean {
  const { packed, expected } = tables();
  const source = new Source(SourceKind.User, owner.normalizedPath, `
function __asSimdUtfTwoByteRows(): usize {
  return memory.data<u8>([${packed.join(",")}]);
}

function __asSimdUtfTwoByteRowsValid(dst: usize, len: i32): bool {
  const end = <u64>dst + <u64>len * 3;
  const packed = __asSimdUtfTwoByteRows();
  if (end > (<u64>memory.size() << 16) ||
      (end > <u64>PACK_123_PTR && <u64>dst < <u64>PACK_123_PTR + 8192) ||
      (end > <u64>packed && <u64>dst < <u64>packed + 8192)) return false;
  const expected = memory.data<u8>([${expected.join(",")}]);
  // An edited length in any other row could move the generic loop's
  // cursor outside the span checked above, invalidating the table guard.
  for (let row: usize = 0; row < 8192; row += 32)
    if (load<u8>(PACK_123_PTR + row) > 12) return false;
  for (let mask: u32 = 0; mask < 16; ++mask) {
    const expanded = (mask & 1) | ((mask & 2) << 1) | ((mask & 4) << 2) | ((mask & 8) << 3);
    const original = PACK_123_PTR + (<usize>(0xaa | expanded) << 5);
    const canonical = expected + (<usize>mask << 5);
    if (load<u8>(original) != load<u8>(canonical) ||
        v128.any_true(v128.xor(v128.load(original, 1), v128.load(canonical, 1)))) return false;
  }
  return true;
}

function __asSimdUtfTwoByteInit(): void {
  let __asSimdTwoByteState: i32 = 0;
}

function __asSimdUtfTwoByteDispatch(): void {
  if (len >= 64 && __asSimdTwoByteState >= 0 && i16x8.all_true(oneOrTwoMask)) {
    if (__asSimdTwoByteState == 0)
      __asSimdTwoByteState = __asSimdUtfTwoByteRowsValid(out, len - i) ? 1 : -1;
    if (__asSimdTwoByteState == 1) {
      const lead = v128.or(i16x8.shr_u(inv, 6), i16x8.splat(0xc0));
      const trail = v128.and(i16x8.shl(inv, 8), i16x8.splat(0x3f00));
      const encoded = v128.or(v128.or(lead, trail), i16x8.splat(<i16>0x8000));
      const lanes = v128.bitselect(inv, encoded, oneByteMask);
      const row = __asSimdUtfTwoByteRows() + (<usize>i16x8.bitmask(oneByteMask) << 5);
      const lengths = load<u16>(row, 16);
      v128.store(out, i8x16.swizzle(lanes, v128.load(row)));
      // Retain the extent of the original second store, including padding.
      store<u64>(out + <usize>(lengths >> 8), 0, 8);
      out += <usize>(lengths & 255);
      i += 8;
      continue;
    }
  }
}
`);
  const previous = parser.currentSource;
  parser.currentSource = owner;
  try {
    const tokenizer = new Tokenizer(source);
    const table = parser.parseTopLevelStatement(tokenizer);
    const guard = parser.parseTopLevelStatement(tokenizer);
    const init = parser.parseTopLevelStatement(tokenizer);
    const dispatch = parser.parseTopLevelStatement(tokenizer);
    if (!(table instanceof FunctionDeclaration) || !(guard instanceof FunctionDeclaration) ||
        !(init instanceof FunctionDeclaration) || !(init.body instanceof BlockStatement) ||
        !(dispatch instanceof FunctionDeclaration) || !(dispatch.body instanceof BlockStatement)) return false;
    owner.statements.push(table, guard);
    encoder.statements.splice(encoder.statements.indexOf(loop), 0, ...init.body.statements);
    body.statements.splice(index, 0, ...dispatch.body.statements);
    return true;
  } finally {
    parser.currentSource = previous;
  }
}
