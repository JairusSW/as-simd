import { utf8_to_utf16le as plain } from "utf-as/assembly/utf/utf8";
import { utf8_to_utf16le as fourByte } from "./four-byte";
export { utf16le_to_utf8 } from "utf-as/assembly/utf/utf8";

@inline function pairedFourByteWords(word: u64): bool {
  return ((word ^ 0x808080f0808080f0) & 0xc0c0c0f8c0c0c0f8) == 0;
}

export function utf8_to_utf16le(src: usize, len: i32, dst: usize): i32 {
  if (len >= 128 && <u64>src + 16 <= (<u64>memory.size() << 16) &&
      pairedFourByteWords(load<u64>(src)) && pairedFourByteWords(load<u64>(src, 8))) {
    return fourByte(src, len, dst);
  }
  return plain(src, len, dst);
}
