export function readCoordinates(value: Canada, output: usize): usize {
  let cursor = output;
  for (let f = 0; f < value.features.length; f++) {
    const rings = value.features[f].geometry.coordinates;
    for (let r = 0; r < rings.length; r++) {
      const pairs = rings[r];
      for (let p = 0; p < pairs.length; p++) {
        const row = pairs[p];
        for (let i = 0; i < row.length; i++) {
          store<f64>(cursor, row[i]);
          cursor += 8;
        }
      }
    }
  }
  return cursor - output;
}
