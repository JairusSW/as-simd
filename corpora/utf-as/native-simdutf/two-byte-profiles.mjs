export function twoByteProfiles(args) {
  if (args.includes("--encode-two-mixed"))
    return { name: "encode-two-mixed", modes: ["prefix", "prefix-mixed"] };
  if (args.includes("--encode-two-prefix"))
    return { name: "encode-two-prefix", modes: ["entry", "prefix"] };
  if (args.includes("--encode-two"))
    return { name: "encode-two", modes: ["fields", "entry", "resume", "compact"] };
}
