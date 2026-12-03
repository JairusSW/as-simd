// Compare two grayscale rasters. The caller supplies one block per 16 pixels.
@inline function total(v: v128): u32 {
  return u32(i32x4.extract_lane(v,0)) + u32(i32x4.extract_lane(v,1)) +
         u32(i32x4.extract_lane(v,2)) + u32(i32x4.extract_lane(v,3));
}
@inline function bytes(v: v128): v128 {
  return i32x4.extadd_pairwise_i16x8_u(i16x8.extadd_pairwise_i8x16_u(v));
}
export function compare(a: usize, b: usize, n: u32, out: usize): void {
  let sad: u32=0, squared: u32=0, light: u32=0;
  let vsad=i32x4.splat(0), vsquared=i32x4.splat(0), vlight=i32x4.splat(0);
  while(n--){
    const x=v128.load(a), y=v128.load(b);
    const difference=i8x16.sub(i8x16.max_u(x,y),i8x16.min_u(x,y));
    const lo=i16x8.extend_low_i8x16_u(difference), hi=i16x8.extend_high_i8x16_u(difference);
    const squares=i32x4.add(i32x4.dot_i16x8_s(lo,lo),i32x4.dot_i16x8_s(hi,hi));
    if(HAND){
      vsad=i32x4.add(vsad,bytes(difference));
      vsquared=i32x4.add(vsquared,squares);
      vlight=i32x4.add(vlight,bytes(x));
    } else {
      sad+=total(bytes(difference));
      squared+=total(squares);
      light+=total(bytes(x));
    }
    a+=16; b+=16;
  }
  store<u32>(out,HAND ? total(vsad) : sad);
  store<u32>(out,HAND ? total(vsquared) : squared,4);
  store<u32>(out,HAND ? total(vlight) : light,8);
}
