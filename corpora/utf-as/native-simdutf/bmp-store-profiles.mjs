export const bmpStoreProfiles = [
  ["BMP pairs", "pair", "overlap"],
  ["Split stores", "pair", "split"],
  ["Exact 48-byte tiles", "pair", "tile"],
  ["Two exact tiles", "quad", "tile"],
  ["Exact tiles with re-entry", "pair", "tile-resume"],
  ["Cold BMP pair dispatch", "pair", "cold-overlap"],
  ["Cold exact-tile dispatch", "quad", "cold-tile"],
];

export const bmpAfterHeading = "Heading: " + "世界漢字中文東京京都。".repeat(1024);

export const bmpStoreFile = (width, stores, engine) => `bmp-store-${width}-${stores}-${engine}`;

export const bmpProbeProfiles = [
  ["Cold BMP pair dispatch", "pair", "cold-overlap"],
  ["Public fallback probe", "pair", "public-overlap"],
];

export const bmpPublicEntry = ["Public entry probe", "pair", "public-entry"];
export const bmpEntryProfiles = [bmpProbeProfiles[1], bmpPublicEntry];
export const bmpPublicTail = ["Public tail dispatch", "pair", "public-tail"];
export const bmpTailProfiles = [bmpPublicEntry, bmpPublicTail];
export const bmpIsolatedTail = ["Separate public BMP helper", "pair", "public-tail-isolated"];
export const bmpIsolatedTailProfiles = [bmpPublicTail, bmpIsolatedTail];

export function bmpStoreCapture(args, shorthand = false) {
  const isolated = args.includes(shorthand ? "--bmp-isolated-tail" : "--encode-bmp-isolated-tail");
  const tail = args.includes(shorthand ? "--bmp-tail-probe" : "--encode-bmp-public-tail");
  const entry = args.includes(shorthand ? "--bmp-entry-probe" : "--encode-bmp-public-entry");
  const probe = args.includes(shorthand ? "--bmp-probe" : "--encode-bmp-public-probe");
  if (isolated) return { profiles: bmpIsolatedTailProfiles, id: "encode-bmp-isolated-tail", probe: true, entry: true };
  if (tail) return { profiles: bmpTailProfiles, id: "encode-bmp-public-tail", probe: true, entry: true };
  if (entry) return { profiles: bmpEntryProfiles, id: "encode-bmp-public-entry", probe: true, entry: true };
  if (probe) return { profiles: bmpProbeProfiles, id: "encode-bmp-public-probe", probe: true, entry: false };
  if (args.includes(shorthand ? "--bmp-stores" : "--encode-bmp-stores"))
    return { profiles: bmpStoreProfiles, id: "encode-bmp-stores", probe: false, entry: false };
  return undefined;
}
