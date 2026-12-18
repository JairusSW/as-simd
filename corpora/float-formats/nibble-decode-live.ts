import { paletteBits as expand } from "./nibble-decode-map";

export function unpack(output: usize, input: usize, lanes: usize): void {
  while (lanes >= 2) {
    const pair = load<u8>(input);
    store<u64>(output, u64(expand(pair)) | (u64(expand(pair >> 4)) << 32));
    input += 1;
    output += 8;
    lanes -= 2;
  }
  if (lanes != 0) store<u32>(output, expand(load<u8>(input)));
}
