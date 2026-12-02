export function asciiBlocks(p:usize, blocks:u32):u32 {
  let ascii:u32=0;
  while(blocks--){
    const bits=load<u64>(p) | load<u64>(p,8);
    ascii += u32((bits & 0x8080808080808080) == 0);
    p+=16;
  }
  return ascii;
}
