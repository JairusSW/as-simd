package main

import (
	"encoding/binary"
	"fmt"
	"os"
	"runtime"

	"github.com/wago-org/wago"
	"github.com/wago-org/wago/codegen"
	x86 "github.com/wago-org/wago/codegen/amd64"
	a64 "github.com/wago-org/wago/codegen/arm64"
)

const spanModule = "as-simd-span"
const spanID = "github.com/JairusSW/as-simd/corpora/wide-stream"

type spanOp struct {
	name      string
	inputs    int
	lookahead int32
}

var spanOps = []spanOp{
	{"i16.add_sat_s", 2, 0}, {"i16.sub", 2, 0}, {"i16.abs", 1, 0},
	{"u8.avgr", 2, 0}, {"u8.max3", 1, 2}, {"andnot", 2, 0}, {"xor_update", 2, 0},
}

type spanProvider struct{}

func (spanProvider) Register(reg *wago.Registrar) error {
	if err := reg.GuestCapability(wago.CapCompilerCodegen, wago.CapabilityDocs("Whole-span SIMD maps over checked linear-memory ranges.")); err != nil {
		return err
	}
	instructions, err := reg.CompilerInstructions()
	if err != nil {
		return err
	}
	for _, op := range spanOps {
		params := []int32{32, 32, 32}
		if op.inputs == 2 {
			params = append(params, 32)
		}
		for _, schedule := range []struct {
			prefix string
			width  int32
		}{{"", 128}, {"memory.", 128}, {"memory256.", 256}} {
			var lowering codegen.Lowering
			if runtime.GOARCH == "amd64" {
				lowering = nativeSpan(op, schedule.prefix != "", schedule.width)
			} else if runtime.GOARCH == "arm64" {
				lowering = nativeSpanARM64(op, schedule.prefix == "memory.", schedule.width)
			}
			handler := portableSpan(op)
			if os.Getenv("AS_SIMD_WAGO_REQUIRE_NATIVE_SPAN") == "1" {
				handler = func(wago.InstructionContext, []wago.Bits) ([]wago.Bits, error) {
					return nil, fmt.Errorf("native span unavailable for %s%s", schedule.prefix, op.name)
				}
			}
			if err := instructions.Define(wago.InstructionSpec{
				Module: spanModule, Name: schedule.prefix + op.name, Input: params, Output: []int32{32},
				Codegen: lowering, Handler: handler,
			}); err != nil {
				return err
			}
		}
	}
	return nil
}

func spanPlugin() wago.PluginProvider {
	return wago.PluginProvider{
		Definition: wago.PluginDefinition{
			ID: spanID, Name: "as-simd span experiment", Version: "0.1.0",
			Description: "Whole-span PCM and image maps with AVX2 and NEON lowerings.",
			Stability:   wago.Experimental,
			Provenance: wago.PluginProvenance{
				Repository: "https://github.com/JairusSW/as-simd",
				License:    "MIT",
			},
			Authorities: []wago.AuthorityRequest{{
				Name: wago.AuthorityCompilerInstructionDefine, Mode: wago.AuthorityRequired,
				Reason: "lower whole-span SIMD maps",
				Scope:  wago.AuthorityScope{Modules: []string{spanModule}},
			}},
		},
		New: func() wago.Plugin { return spanProvider{} },
	}
}

func portableSpan(op spanOp) wago.InstructionHandler {
	return func(ctx wago.InstructionContext, args []wago.Bits) ([]wago.Bits, error) {
		status := func(value uint32) ([]wago.Bits, error) {
			bits, err := wago.BitsFromUint32(32, value)
			return []wago.Bits{bits}, err
		}
		length := uint64(args[op.inputs+1].Uint32())
		if length < 128 || length%128 != 0 {
			return status(0)
		}
		memory := ctx.Memory()
		var starts [3]uint64
		for i := 0; i <= op.inputs; i++ {
			last := uint64(args[i].Uint32())
			before := length - 32
			if i == 1 {
				before += uint64(op.lookahead)
			}
			if last < before {
				return status(0)
			}
			if last+32 > uint64(len(memory)) {
				return nil, &wago.TrapError{Code: wago.TrapLinMemOutOfBounds}
			}
			starts[i] = last - before
		}
		for offset := uint64(0); offset < length; offset += 32 {
			dst, a, b := starts[0]+offset, starts[1]+offset, starts[2]+offset
			var block [32]byte
			switch op.name {
			case "i16.add_sat_s", "i16.sub", "i16.abs":
				for i := uint64(0); i < 32; i += 2 {
					x := int32(int16(binary.LittleEndian.Uint16(memory[a+i:])))
					switch op.name {
					case "i16.add_sat_s":
						x += int32(int16(binary.LittleEndian.Uint16(memory[b+i:])))
						x = max(-32768, min(32767, x))
					case "i16.sub":
						x -= int32(int16(binary.LittleEndian.Uint16(memory[b+i:])))
					case "i16.abs":
						if x < 0 {
							x = -x
						}
					}
					binary.LittleEndian.PutUint16(block[i:], uint16(x))
				}
			case "u8.avgr", "u8.max3", "andnot", "xor_update":
				for i := uint64(0); i < 32; i++ {
					switch op.name {
					case "u8.avgr":
						block[i] = byte((uint16(memory[a+i]) + uint16(memory[b+i]) + 1) >> 1)
					case "u8.max3":
						block[i] = max(memory[a+i], memory[a+i+1], memory[a+i+2])
					case "andnot":
						block[i] = memory[a+i] &^ memory[b+i]
					case "xor_update":
						block[i] = memory[a+i] ^ memory[b+i] ^ memory[dst+i]
					}
				}
			}
			copy(memory[dst:], block[:])
		}
		return status(1)
	}
}

func nativeSpan(op spanOp, foldLoads bool, step int32) *x86.Lowering {
	return &x86.Lowering{
		Compatibility: x86.CompatibilityFullAccess,
		Features:      x86.FeatureAVX2,
		Emit: func(ctx x86.Context) error {
			a := ctx.Encoder()
			length, err := ctx.InputI32(op.inputs + 1)
			if err != nil {
				return err
			}
			status := ctx.AllocGP(length)
			cursor := ctx.AllocGP(length, status)
			a.MovImm32(status, 0)
			a.AluRI(7, length, 128, false) // cmp
			invalid := []int{a.JccPlaceholder(x86.CondB)}
			a.TestImm(length, 127, false)
			invalid = append(invalid, a.JccPlaceholder(x86.CondNE))

			a.MovRegReg32(cursor, length)
			a.AluRI(5, cursor, 32, false) // sub
			var pointers [3]x86.Reg
			x := ctx.AllocYMM()
			for i := 0; i <= op.inputs; i++ {
				base, last, disp, err := ctx.CheckedMemory(i, 0, 32)
				if err != nil {
					return err
				}
				lookahead := int32(0)
				if i == 1 {
					lookahead = op.lookahead
				}
				if lookahead != 0 {
					a.AluRI(0, cursor, lookahead, false) // add
				}
				a.Cmp32(last, cursor)
				invalid = append(invalid, a.JccPlaceholder(x86.CondB))
				// CheckedMemory can defer the actual check to the guard pages.
				// Touch every endpoint before writing anything. The ranges
				// from the recovered starts to those endpoints are contiguous.
				a.YMovdquLoadIdx(x, base, last, disp)
				a.Sub32(last, cursor)
				a.Add64(last, base)
				if disp != 0 {
					a.AluRI(0, last, disp, true)
				}
				if lookahead != 0 {
					a.AluRI(5, cursor, lookahead, false)
				}
				pointers[i] = last
			}

			y := ctx.AllocYMM(x)
			z := ctx.AllocYMM(x, y)
			a.MovImm32(cursor, 0)
			emitTile := func(width int32) {
				for offset := int32(0); offset < width; offset += 32 {
					if foldLoads && op.name != "i16.abs" {
						emitSpanMemoryOperand(a, op, pointers, cursor, offset, x)
						continue
					}
					a.YMovdquLoadIdx(x, pointers[1], cursor, offset)
					if op.inputs == 2 {
						a.YMovdquLoadIdx(y, pointers[2], cursor, offset)
					}
					switch op.name {
					case "i16.add_sat_s":
						a.YPaddsw(x, x, y)
					case "i16.sub":
						a.YPsubw(x, x, y)
					case "i16.abs":
						a.YPabsw(x, x)
					case "u8.avgr":
						a.YPavgb(x, x, y)
					case "u8.max3":
						a.YMovdquLoadIdx(y, pointers[1], cursor, offset+1)
						a.YMovdquLoadIdx(z, pointers[1], cursor, offset+2)
						a.YPmaxub(x, x, y)
						a.YPmaxub(x, x, z)
					case "andnot":
						a.YPandn(x, y, x)
					case "xor_update":
						a.YMovdquLoadIdx(z, pointers[0], cursor, offset)
						a.YPxor(x, x, y)
						a.YPxor(x, x, z)
					}
					a.YMovdquStoreIdx(pointers[0], cursor, x, offset)
				}
				a.AluRI(0, cursor, width, false)
			}
			var tail int
			if step == 256 {
				a.AluRI(7, length, 256, false)
				tail = a.JccPlaceholder(x86.CondB)
				a.MovRegReg32(status, length)
				a.AluRI(4, status, -256, false) // and
			}
			start := a.Len()
			emitTile(step)
			if step == 256 {
				a.Cmp32(cursor, status)
			} else {
				a.Cmp32(cursor, length)
			}
			a.PatchRel32(a.JccPlaceholder(x86.CondB), start)
			if step == 256 {
				a.PatchRel32(tail, a.Len())
				a.Cmp32(cursor, length)
				done := a.JccPlaceholder(x86.CondE)
				emitTile(128)
				a.PatchRel32(done, a.Len())
			}
			a.MovImm32(status, 1)
			for _, branch := range invalid {
				a.PatchRel32(branch, a.Len())
			}
			ctx.ReleaseVector(x)
			ctx.ReleaseVector(y)
			ctx.ReleaseVector(z)
			ctx.ReleaseGP(length)
			ctx.ReleaseGP(cursor)
			for _, pointer := range pointers[:op.inputs+1] {
				ctx.ReleaseGP(pointer)
			}
			return ctx.OutputI32(status)
		},
	}
}

func emitSpanMemoryOperand(a *x86.Asm, op spanOp, ptr [3]x86.Reg, cursor x86.Reg, offset int32, value x86.Reg) {
	// The pinned encoder's packed-double helper emits the VEX.256.66.0F
	// memory form shared by these integer operations. The opcode selects
	// the operation, and the last flag selects the mandatory 0x66 prefix.
	mem := func(opcode byte, source x86.Reg, disp int32) {
		a.YFPackedMemIdx(opcode, value, value, source, cursor, disp, true)
	}
	input, rhs := ptr[1], ptr[2]
	if op.name == "andnot" {
		input, rhs = rhs, input
	}
	a.YMovdquLoadIdx(value, input, cursor, offset)
	switch op.name {
	case "i16.add_sat_s":
		mem(0xed, rhs, offset)
	case "i16.sub":
		mem(0xf9, rhs, offset)
	case "u8.avgr":
		mem(0xe0, rhs, offset)
	case "u8.max3":
		mem(0xde, input, offset+1)
		mem(0xde, input, offset+2)
	case "andnot":
		mem(0xdf, rhs, offset)
	case "xor_update":
		mem(0xef, rhs, offset)
		mem(0xef, ptr[0], offset)
	}
	a.YMovdquStoreIdx(ptr[0], cursor, value, offset)
}

func nativeSpanARM64(op spanOp, mixed bool, width int32) *a64.Lowering {
	return &a64.Lowering{
		Compatibility: a64.CompatibilityFullAccess,
		Emit: func(ctx a64.Context) error {
			a := ctx.Encoder()
			remaining, err := ctx.InputI32(op.inputs + 1)
			if err != nil {
				return err
			}
			status := ctx.AllocGP()
			distance := ctx.AllocGP()
			a.Movz32(status, 0, 0)
			a.CmpImm32(remaining, 128)
			invalid := []int{a.Bcond(a64.CondCC)}
			a.AndImm32(distance, remaining, 127)
			invalid = append(invalid, a.Cbnz32(distance))
			a.SubImm32(distance, remaining, 32)

			x, hi := ctx.AllocVector(), ctx.AllocVector()
			var ptr [3]a64.Reg
			pointers := ptr[:op.inputs+1]
			for i := range pointers {
				base, last, disp, err := ctx.CheckedMemory(i, 0, 32)
				if err != nil {
					return err
				}
				lookahead := uint32(0)
				if i == 1 {
					lookahead = uint32(op.lookahead)
				}
				if lookahead != 0 {
					a.AddImm32(distance, distance, lookahead)
				}
				a.CmpReg32(last, distance)
				invalid = append(invalid, a.Bcond(a64.CondCC))
				// Guard-page builds check the whole span by touching its final
				// 32 bytes before issuing any writes. The subtraction also
				// verifies that the recovered start is in linear memory.
				a.Add64(last, last, base)
				a.LdrQ(x, last, disp)
				a.LdrQ(hi, last, disp+16)
				a.Sub64(last, last, distance)
				if disp != 0 {
					return fmt.Errorf("unexpected displacement in ARM64 span check: %d", disp)
				}
				if lookahead != 0 {
					a.SubImm32(distance, distance, lookahead)
				}
				pointers[i] = last
			}
			ctx.ReleaseGP(distance)

			y, yh := ctx.AllocVector(), ctx.AllocVector()
			z, zh := ctx.AllocVector(), ctx.AllocVector()
			useMixed := mixed && (op.name == "andnot" || op.name == "xor_update")
			windowTailInGP := mixed && op.name == "u8.max3"
			var loWord, hiWord, loOther, hiOther, ones, lookaheadWord a64.Reg
			if windowTailInGP {
				lookaheadWord = ctx.AllocGP()
			}
			if useMixed {
				loWord, hiWord, loOther, hiOther = ctx.AllocGP(), ctx.AllocGP(), ctx.AllocGP(), ctx.AllocGP()
				if op.name == "andnot" {
					ones = ctx.AllocGP()
					a.Movn64(ones, 0, 0)
				}
			}
			emitTile := func(bytes int32) {
				for off := int32(0); off < bytes; off += 32 {
					if useMixed && off%64 == 0 {
						a.LdrQ(x, ptr[1], off)
						a.LdrQ(y, ptr[2], off)
						a.LdpOffset(loWord, hiWord, ptr[1], off+16)
						a.LdpOffset(loOther, hiOther, ptr[2], off+16)
						if op.name == "andnot" {
							a.NeonAndn16b(x, x, y)
							a.Eor64(loOther, loOther, ones)
							a.Eor64(hiOther, hiOther, ones)
							a.And64(loWord, loWord, loOther)
							a.And64(hiWord, hiWord, hiOther)
						} else {
							a.Eor16b(x, x, y)
							a.Eor64(loWord, loWord, loOther)
							a.Eor64(hiWord, hiWord, hiOther)
							a.LdrQ(z, ptr[0], off)
							a.LdpOffset(loOther, hiOther, ptr[0], off+16)
							a.Eor16b(x, x, z)
							a.Eor64(loWord, loWord, loOther)
							a.Eor64(hiWord, hiWord, hiOther)
						}
						a.StrQ(ptr[0], off, x)
						a.StpOffset(loWord, hiWord, ptr[0], off+16)
						continue
					}
					a.LdpQ(x, hi, ptr[1], off)
					if op.inputs == 2 {
						a.LdpQ(y, yh, ptr[2], off)
					}
					switch op.name {
					case "i16.add_sat_s":
						a.NeonSqaddH(x, x, y)
						a.NeonSqaddH(hi, hi, yh)
					case "i16.sub":
						a.NeonSubH(x, x, y)
						a.NeonSubH(hi, hi, yh)
					case "i16.abs":
						a.NeonAbsH(x, x)
						a.NeonAbsH(hi, hi)
					case "u8.avgr":
						a.NeonUrhaddB(x, x, y)
						a.NeonUrhaddB(hi, hi, yh)
					case "u8.max3":
						if windowTailInGP {
							// The full span only promises two bytes of lookahead.
							a.Ldrh(lookaheadWord, ptr[1], uint32(off+32))
							a.FmovFromGpr(z, lookaheadWord, false)
							a.NeonExt16b(y, x, hi, 1)
							a.NeonExt16b(yh, x, hi, 2)
							a.NeonUmaxB(x, x, y)
							a.NeonUmaxB(x, x, yh)
							a.NeonExt16b(y, hi, z, 1)
							a.NeonExt16b(yh, hi, z, 2)
							a.NeonUmaxB(hi, hi, y)
							a.NeonUmaxB(hi, hi, yh)
						} else {
							a.LdrQ(y, ptr[1], off+1)
							a.LdrQ(yh, ptr[1], off+17)
							a.LdrQ(z, ptr[1], off+2)
							a.LdrQ(zh, ptr[1], off+18)
							a.NeonUmaxB(x, x, y)
							a.NeonUmaxB(hi, hi, yh)
							a.NeonUmaxB(x, x, z)
							a.NeonUmaxB(hi, hi, zh)
						}
					case "andnot":
						a.NeonAndn16b(x, x, y)
						a.NeonAndn16b(hi, hi, yh)
					case "xor_update":
						a.LdpQ(z, zh, ptr[0], off)
						a.Eor16b(x, x, y)
						a.Eor16b(hi, hi, yh)
						a.Eor16b(x, x, z)
						a.Eor16b(hi, hi, zh)
					}
					a.StpQ(x, hi, ptr[0], off)
				}
			}
			start := a.Len()
			if width == 256 {
				a.CmpImm32(remaining, 256)
				tail := a.Bcond(a64.CondCC)
				emitTile(256)
				for _, reg := range pointers {
					a.AddImm64(reg, reg, 256)
				}
				a.SubImm32(remaining, remaining, 256)
				a.PatchBranch19(a.Cbnz32(remaining), start)
				done := a.Branch()
				a.PatchBranch19(tail, a.Len())
				emitTile(128)
				a.PatchBranch26(done, a.Len())
			} else {
				emitTile(128)
				for _, reg := range pointers {
					a.AddImm64(reg, reg, 128)
				}
				a.SubsImm32(remaining, remaining, 128)
				a.PatchBranch19(a.Bcond(a64.CondNE), start)
			}
			a.Movz32(status, 1, 0)
			for _, branch := range invalid {
				a.PatchBranch19(branch, a.Len())
			}
			for _, reg := range []a64.Reg{x, hi, y, yh, z, zh} {
				ctx.ReleaseVector(reg)
			}
			if windowTailInGP {
				ctx.ReleaseGP(lookaheadWord)
			}
			if useMixed {
				for _, reg := range []a64.Reg{loWord, hiWord, loOther, hiOther} {
					ctx.ReleaseGP(reg)
				}
				if op.name == "andnot" {
					ctx.ReleaseGP(ones)
				}
			}
			ctx.ReleaseGP(remaining)
			for _, reg := range pointers {
				ctx.ReleaseGP(reg)
			}
			return ctx.OutputI32(status)
		},
	}
}
