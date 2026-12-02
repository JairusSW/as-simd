"""Model the four-block inner loops from Hub's V8 TurboFan machine code."""
import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path


def run(tool, *args, source=None):
    return subprocess.run([tool, *args], input=source, text=True, check=True,
                          capture_output=True).stdout


def loop_bytes(listing, index):
    section, = (part for part in listing.split("--- WebAssembly code ---")
                if f"\nindex: {index}\n" in part)
    if "\ncompiler: TurboFan\n" not in section:
        raise ValueError("Expected TurboFan machine code")
    instructions = {}
    for offset, raw, asm in re.findall(r"^0x\w+\s+([a-f0-9]+)\s+([a-f0-9]+)\s+(.*)$", section, re.M):
        end = int(offset, 16)
        instructions[end] = (bytes.fromhex(raw), asm)
        back = re.match(r"jnc .*<\+0x([a-f0-9]+)>", asm)
        if back and (start := int(back[1], 16)) < end:
            body = [op for at, op in instructions.items() if start <= at <= end]
            if not any(re.match(r"subl \w+,0x4$", op) for _, op in body):
                raise ValueError("Unexpected loop stride")
            data = b"".join(raw for raw, _ in body)
            if len(data) != end + len(instructions[end][0]) - start:
                raise ValueError("Missing instruction bytes")
            return data, len(body)
    raise ValueError("Missing four-block loop")


def model(data, count, mc, mca):
    # Decode original bytes so the host assembler need not parse V8's syntax.
    source = " ".join(f"0x{b:02x}" for b in data)
    asm = run(mc, "--disassemble", "--triple=x86_64", source=source)
    result = json.loads(run(mca, "-mtriple=x86_64", "-mcpu=znver4",
                            "-iterations=100", "-noalias=true", "-timeline",
                            "-timeline-max-iterations=4", "-timeline-max-cycles=0",
                            "-json", source=asm))["CodeRegions"][0]
    ops = result["Instructions"]
    if len(ops) != count:
        raise ValueError("Decoded instruction count differs from V8")
    # TurboFan may unroll the source loop further. Each counter decrement
    # consumes four 16-byte blocks, including copies with an early exit.
    groups = sum(bool(re.match(r"subl\s+\$4, %\w+$", op.strip())) for op in ops)
    if not groups:
        raise ValueError("Expected a four-block counter decrement")
    gp, vec = set(), set()
    events = result["TimelineView"]["TimelineInfo"]
    for i, event in enumerate(events):
        op = ops[i % count].split()[0]
        # Only count computation in the field/popcount expressions. Exclude
        # address updates, memory operations, moves and branch instructions.
        if op in {"shrq", "shlq", "andq", "orq", "xorq", "subq", "addq"}:
            gp.add(event["CycleIssued"])
        elif re.match(r"^vp(?:srl|sll|and|or|xor|add|sub|shuf|popcnt)", op):
            vec.add(event["CycleIssued"])
    return {"instructionsPerLoop": count, "bytesPerLoop": groups * 64,
            "cyclesPer64Bytes": result["SummaryView"]["TotalCycles"] / (100 * groups),
            "timelineInstructions": len(events),
            "mixedArithmeticIssueCycles": len(gp & vec),
            "loopSha256": hashlib.sha256(data).hexdigest(),
            "loopBytes": data.hex()}


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("listings", type=Path, help="directory from capture-loops.mjs, or a recorded model JSON file")
    p.add_argument("--mc", default="llvm-mc")
    p.add_argument("--mca", default="llvm-mca")
    args = p.parse_args()
    if args.listings.is_file():
        saved = json.loads(args.listings.read_text())
        for row in saved["rows"]:
            result = model(bytes.fromhex(row["loopBytes"]), row["instructionsPerLoop"],
                           args.mc, args.mca)
            if any(row[key] != value for key, value in result.items()):
                raise ValueError(f"Model differs for {row['module']} {row['function']}")
        print(f"Reproduced all {len(saved['rows'])} loop simulations.")
        raise SystemExit
    manifest = json.loads((args.listings / "manifest.json").read_text())
    rows = []
    for entry in manifest["modules"]:
        for name, index in entry["exports"].items():
            raw, count = loop_bytes((args.listings / entry["listing"]).read_text(), index)
            rows.append(dict(module=entry["module"], function=name, moduleSha256=entry["sha256"],
                             **model(raw, count, args.mc, args.mca)))
    print(json.dumps(dict(llvm=run(args.mca, "--version").splitlines()[0],
                          cpu=manifest["cpu"], node=manifest["node"], v8=manifest["v8"],
                          target="znver4", iterations=100, noalias=True, rows=rows), indent=2))
