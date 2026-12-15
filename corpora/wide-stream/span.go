package main

import (
	"encoding/binary"
	"runtime"

	"github.com/wago-org/wago"
	"github.com/wago-org/wago/codegen"
	x86 "github.com/wago-org/wago/codegen/amd64"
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
			}
			if err := instructions.Define(wago.InstructionSpec{
				Module: spanModule, Name: schedule.prefix + op.name, Input: params, Output: []int32{32},
				Codegen: lowering, Handler: portableSpan(op),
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
			Description: "Whole-span PCM and image maps with an AMD64 AVX2 lowering.",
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
