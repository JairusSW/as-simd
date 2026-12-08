@inline function columnRotate16(v: v128): v128 {
  return i8x16.shuffle(v, v, 2,3,0,1, 6,7,4,5, 10,11,8,9, 14,15,12,13);
}

@inline function columnRotate8(v: v128): v128 {
  return i8x16.shuffle(v, v, 1,2,3,0, 5,6,7,4, 9,10,11,8, 13,14,15,12);
}

@inline function columnRotate12(v: v128): v128 {
  return v128.or(i32x4.shr_u(v, 12), i32x4.shl(v, 20));
}

@inline function columnRotate7(v: v128): v128 {
  return v128.or(i32x4.shr_u(v, 7), i32x4.shl(v, 25));
}
