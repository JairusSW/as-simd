// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.
//
// SPDX-License-Identifier: MPL-2.0
// Copyright (c) 2026 Jairus Tanaka

@inline function structure16(block: v128): i32 {
  const folded = v128.and(block, i16x8.splat(<i16>0xffdf));
  const brackets = v128.or(
    i16x8.eq(folded, i16x8.splat(91)),
    i16x8.eq(folded, i16x8.splat(93)),
  );
  return i16x8.bitmask(v128.or(brackets, i16x8.eq(block, i16x8.splat(34))));
}

function structure8(packed: v128): i32 {
  // Relative to '[', the four brackets have byte offsets 0, 2, 32 and 34.
  // Clearing just those two bits after subtraction matches exactly that set,
  // including with wrapping byte subtraction. Saturated non-ASCII lanes still
  // cannot match. This replaces folding plus two bracket comparisons.
  const brackets = i8x16.eq(
    v128.and(i8x16.sub(packed, i8x16.splat(91)), i8x16.splat(<i8>0xdd)),
    i8x16.splat(0),
  );
  return i8x16.bitmask(v128.or(brackets, i8x16.eq(packed, i8x16.splat(34))));
}

export function scanComposite(begin: usize, limit: usize): usize {
  // Classify bounded batches, then visit structural events in source order.
  // Quote parity removes brackets inside strings without visiting every quote.
  // Escaped batches retain the scalar backslash-parity check.
  let nesting: i32 = 1;
  let cursor = begin + 2;
  const limitNarrow = limit >= 16 ? limit - 16 : 0;
  let quoted = false;

  // Classify 64 UTF-16 code units per bounded batch. Packing before
  // classification halves the vector comparisons and mask extractions; walk
  // every event in order so a closing root still stops inside the batch.
  const limitWide = limit >= 128 ? limit - 128 : 0;
  while (cursor <= limitWide) {
    const packed0 = i8x16.narrow_i16x8_u(load<v128>(cursor), load<v128>(cursor, 16));
    const packed1 = i8x16.narrow_i16x8_u(
      load<v128>(cursor + 32),
      load<v128>(cursor + 48),
    );
    const packed2 = i8x16.narrow_i16x8_u(
      load<v128>(cursor + 64),
      load<v128>(cursor + 80),
    );
    const packed3 = i8x16.narrow_i16x8_u(
      load<v128>(cursor + 96),
      load<v128>(cursor + 112),
    );
    let mask: u64 =
      (<u64>structure8(packed0)) |
      ((<u64>structure8(packed1)) << 16) |
      ((<u64>structure8(packed2)) << 32) |
      ((<u64>structure8(packed3)) << 48);
    const quotes: u64 =
      (<u64>i8x16.bitmask(i8x16.eq(packed0, i8x16.splat(34)))) |
      ((<u64>i8x16.bitmask(i8x16.eq(packed1, i8x16.splat(34)))) << 16) |
      ((<u64>i8x16.bitmask(i8x16.eq(packed2, i8x16.splat(34)))) << 32) |
      ((<u64>i8x16.bitmask(i8x16.eq(packed3, i8x16.splat(34)))) << 48);
    // Quote-free batches retain the carry state. Otherwise a prefix XOR
    // identifies all lanes inside strings, including a string from the prior batch.
    if (quotes == 0) {
      if (quoted) mask = 0;
    } else {
      const slashes = i8x16.bitmask(
        v128.or(
          v128.or(
            i8x16.eq(packed0, i8x16.splat(92)),
            i8x16.eq(packed1, i8x16.splat(92)),
          ),
          v128.or(
            i8x16.eq(packed2, i8x16.splat(92)),
            i8x16.eq(packed3, i8x16.splat(92)),
          ),
        ),
      );
      // Escapes need the scalar parity check, including a run ending in the
      // previous batch. Keep its exact behavior before resuming the wide loop.
      if (slashes || (quoted && load<u16>(cursor - 2) == 92)) {
        while (mask != 0) {
          const lane = usize(ctz(mask) << 1);
          mask &= mask - 1;
          const eventPtr = cursor + lane;
          const code = load<u16>(eventPtr);

          if (code == 34) {
            if (!quoted) {
              quoted = true;
            } else {
              let slash = eventPtr - 2;
              let escaped = false;
              while (slash > begin && load<u16>(slash) == 92) {
                escaped = !escaped;
                slash -= 2;
              }
              if (!escaped) quoted = false;
            }
            continue;
          }
          if (quoted) continue;

          const folded = code & 0xffdf;
          if (folded == 91) {
            nesting++;
          } else if (folded == 93 && --nesting == 0) {
            return eventPtr + 2;
          }
        }

        cursor += 128;
        continue;
      }
      let inside = quotes;
      inside ^= inside << 1;
      inside ^= inside << 2;
      inside ^= inside << 4;
      inside ^= inside << 8;
      inside ^= inside << 16;
      inside ^= inside << 32;
      if (quoted) inside = ~inside;
      quoted = <i64>inside < 0;
      mask &= ~inside & ~quotes;
    }
    while (mask != 0) {
      const lane = usize(ctz(mask) << 1);
      mask &= mask - 1;
      const eventPtr = cursor + lane;
      const folded = load<u16>(eventPtr) & 0xffdf;
      if (folded == 91) nesting++;
      else if (folded == 93 && --nesting == 0) return eventPtr + 2;
    }
    cursor += 128;
  }

  while (cursor <= limitNarrow) {
    let mask = structure16(load<v128>(cursor));
    while (mask != 0) {
      const lane = usize(ctz(mask) << 1);
      mask &= mask - 1;
      const eventPtr = cursor + lane;
      const code = load<u16>(eventPtr);

      if (code == 34) {
        if (!quoted) {
          quoted = true;
        } else {
          let slash = eventPtr - 2;
          let escaped = false;
          while (slash > begin && load<u16>(slash) == 92) {
            escaped = !escaped;
            slash -= 2;
          }
          if (!escaped) quoted = false;
        }
        continue;
      }
      if (quoted) continue;

      const folded = code & 0xffdf;
      if (folded == 91) {
        nesting++;
      } else if (folded == 93 && --nesting == 0) {
        return eventPtr + 2;
      }
    }
    cursor += 16;
  }

  while (cursor < limit) {
    const code = load<u16>(cursor);
    if (code == 34) {
      if (!quoted) {
        quoted = true;
      } else {
        let slash = cursor - 2;
        let escaped = false;
        while (slash > begin && load<u16>(slash) == 92) {
          escaped = !escaped;
          slash -= 2;
        }
        if (!escaped) quoted = false;
      }
    } else if (!quoted) {
      const folded = code & 0xffdf;
      if (folded == 91) {
        nesting++;
      } else if (folded == 93 && --nesting == 0) {
        return cursor + 2;
      }
    }
    cursor += 2;
  }
  return 0;
}
