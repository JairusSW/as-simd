// Count all-ASCII 16-byte blocks. Text pipelines use this condition to
// dispatch a full block to their fixed-width conversion path.
export function asciiBlocks(p:usize, blocks:u32):u32 {
  let ascii:u32=0;
  while(blocks--){
    ascii += u32(i8x16.bitmask(v128.load(p)) == 0);
    p+=16;
  }
  return ascii;
}
