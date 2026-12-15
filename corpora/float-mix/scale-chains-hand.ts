// Four ordered vector updates per iteration. Each write follows its original input load.

@inline function audioCalibrationVector(dst: usize, src: usize): void {
  v128.store(dst, f32x4.mul(f32x4.mul(f32x4.mul(v128.load(src), f32x4.splat(8.0)), f32x4.splat(0.25)), f32x4.splat(2.0)));
}

@inline function temporaryAttenuationVector(dst: usize, src: usize): void {
  v128.store(dst, f32x4.mul(f32x4.div(v128.load(src), f32x4.splat(4294967296.0)), f32x4.splat(4294967296.0)));
}

@inline function invertedEnvelopeVector(dst: usize, src: usize): void {
  v128.store(dst, f64x2.neg(f64x2.abs(f64x2.mul(f64x2.mul(f64x2.div(v128.load(src), f64x2.splat(8.0)), f64x2.splat(-16.0)), f64x2.splat(4.0)))));
}

@inline function scientificGainVector(dst: usize, src: usize): void {
  v128.store(dst, f64x2.mul(f64x2.mul(f64x2.div(f64x2.mul(v128.load(src), f64x2.splat(1.2676506002282294e+30)), f64x2.splat(1125899906842624.0)), f64x2.splat(32.0)), f64x2.splat(0.5)));
}

@inline function update(dst: usize, src: usize, kind: i32): void {
  if (kind == 0) audioCalibrationVector(dst, src);
  else if (kind == 1) temporaryAttenuationVector(dst, src);
  else if (kind == 2) invertedEnvelopeVector(dst, src);
  else if (kind == 3) scientificGainVector(dst, src);
}

@inline function ordered(dst: usize, src: usize, blocks: u32, kind: i32): void {
  while (blocks >= 4) {
    update(dst, src, kind);
    update(dst + 16, src + 16, kind);
    update(dst + 32, src + 32, kind);
    update(dst + 48, src + 48, kind);
    dst += 64;
    src += 64;
    blocks -= 4;
  }
  while (blocks--) {
    update(dst, src, kind);
    dst += 16;
    src += 16;
  }
}

export function audioCalibration(dst: usize, src: usize, unused: usize, blocks: u32): void {
  ordered(dst, src, blocks, 0);
}

export function temporaryAttenuation(dst: usize, src: usize, unused: usize, blocks: u32): void {
  ordered(dst, src, blocks, 1);
}

export function invertedEnvelope(dst: usize, src: usize, unused: usize, blocks: u32): void {
  ordered(dst, src, blocks, 2);
}

export function scientificGain(dst: usize, src: usize, unused: usize, blocks: u32): void {
  ordered(dst, src, blocks, 3);
}
