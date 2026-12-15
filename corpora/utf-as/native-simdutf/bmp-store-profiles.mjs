export const bmpStoreProfiles = [
  ["BMP pairs", "pair", "overlap"],
  ["Split stores", "pair", "split"],
  ["Exact 48-byte tiles", "pair", "tile"],
  ["Two exact tiles", "quad", "tile"],
  ["Exact tiles with re-entry", "pair", "tile-resume"],
];

export const bmpAfterHeading = "Heading: " + "世界漢字中文東京京都。".repeat(1024);

export const bmpStoreFile = (width, stores, engine) => `bmp-store-${width}-${stores}-${engine}`;
