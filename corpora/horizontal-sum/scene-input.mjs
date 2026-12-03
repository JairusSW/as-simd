export function rasterize(rings, width, height) {
  let west = Infinity,
    east = -Infinity,
    south = Infinity,
    north = -Infinity;
  for (const ring of rings)
    for (const [x, y] of ring) {
      west = Math.min(west, x);
      east = Math.max(east, x);
      south = Math.min(south, y);
      north = Math.max(north, y);
    }
  const size = width * height,
    frames = new Uint8Array(size * 2);
  const px = (x) => 1 + Math.round(((x - west) * (width - 4)) / (east - west));
  const py = (y) =>
    1 + Math.round(((north - y) * (height - 4)) / (north - south));
  for (const ring of rings)
    for (let i = 1; i < ring.length; i++) {
      let x = px(ring[i - 1][0]),
        y = py(ring[i - 1][1]);
      const endX = px(ring[i][0]),
        endY = py(ring[i][1]);
      const dx = Math.abs(endX - x),
        dy = -Math.abs(endY - y);
      const sx = x < endX ? 1 : -1,
        sy = y < endY ? 1 : -1;
      let error = dx + dy;
      for (;;) {
        const index = y * width + x;
        frames[index] = 255;
        frames[size + index + 1] = 208;
        if (x === endX && y === endY) break;
        const twice = 2 * error;
        if (twice >= dy) {
          error += dy;
          x += sx;
        }
        if (twice <= dx) {
          error += dx;
          y += sy;
        }
      }
    }
  return frames;
}
