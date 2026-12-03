@inline function total(v: v128): i32 {
  return i32x4.extract_lane(v,3) + i32x4.extract_lane(v,0) +
         i32x4.extract_lane(v,2) + i32x4.extract_lane(v,1);
}
// The last vector and the wrapped countdown remain live after the loop.
export function live(p:usize,n:u32,out:usize,seed:i32):i32 {
  let sum=seed, v=i32x4.splat(-1);
  while(n--){v=v128.load(p);sum+=total(v);p+=16;}
  v128.store(out,v);
  return sum+i32(n);
}
export function feedback(p:usize,n:u32,out:usize,seed:i32):i32 {
  let sum=seed;
  while(n--){sum+=total(v128.load(p+usize(sum&7)));p+=16;store<i32>(out,sum);}
  return sum;
}
export function repeated(p:usize,n:u32):i32 {
  let sum=0;
  while(n--){const v=v128.load(p);sum+=i32x4.extract_lane(v,0)+i32x4.extract_lane(v,1)+i32x4.extract_lane(v,2)+i32x4.extract_lane(v,0);p+=16;}
  return sum;
}
export function window(p: usize, length: i32, seed: i32): i32 {
  let sum = seed;
  for (let pos = 0; pos + 16 <= length; pos += 16) sum += total(v128.load(p + usize(pos)));
  return sum;
}
export function stopsOnSum(p: usize, stop: i32): i32 {
  let sum = 0;
  while (sum < stop) {
    sum += total(v128.load(p));
    p += 16;
  }
  return sum;
}
export function dependent(p: usize, n: u32, out: usize, seed: i32): i32 {
  let a=seed,b=~seed;
  while(n--){
    a+=total(v128.load(p));
    b+=total(v128.load(p+usize(a&7)));
    store<i32>(out,b);
    p+=16;
  }
  return a ^ b;
}
