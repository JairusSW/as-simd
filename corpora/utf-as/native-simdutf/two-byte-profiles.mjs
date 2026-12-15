export function twoByteProfiles(args) {
  if (args.includes("--encode-two-public"))
    return { name: "encode-two-public", modes: ["prefix-wide", "prefix-mixed-wide", "public"] };
  if (args.includes("--encode-two-inline"))
    return { name: "encode-two-inline", modes: ["prefix-wide", "prefix-mixed-wide", "inline", "inline-word"] };
  if (args.includes("--encode-two-wide"))
    return { name: "encode-two-wide", modes: ["prefix-deferred", "prefix-wide", "prefix-mixed-deferred", "prefix-mixed-wide"] };
  if (args.includes("--encode-two-padding"))
    return { name: "encode-two-padding", modes: ["prefix", "prefix-deferred", "prefix-mixed", "prefix-mixed-deferred"] };
  if (args.includes("--encode-two-mixed"))
    return { name: "encode-two-mixed", modes: ["prefix", "prefix-mixed"] };
  if (args.includes("--encode-two-prefix"))
    return { name: "encode-two-prefix", modes: ["entry", "prefix"] };
  if (args.includes("--encode-two"))
    return { name: "encode-two", modes: ["fields", "entry", "resume", "compact"] };
}
