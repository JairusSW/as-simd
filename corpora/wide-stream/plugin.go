package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"

	"github.com/JairusSW/wide"
	"github.com/wago-org/wago"
)

func init() {
	configureWideRuntime = registerWide
	verifyWideStreams = checkWideStreams
}

func registerWide(rt *wago.Runtime) {
	definition := wide.Definition()
	digest, err := wago.DefinitionDigest(definition)
	must(err)
	must(rt.LoadPlugins(context.Background(), wago.PluginSet{
		Providers: []wago.PluginProvider{wide.Provider()},
		Selections: []wago.PluginSelection{{
			ID: definition.ID, DefinitionDigest: digest, Direct: true,
			Dependencies: map[string]string{},
			Grants: []wago.AuthorityGrant{
				{Name: wago.AuthorityCompilerTypeDefine, Scope: wago.AuthorityScope{Modules: []string{"wide"}}},
				{Name: wago.AuthorityCompilerInstructionDefine, Scope: wago.AuthorityScope{Modules: []string{wide.InstructionModule}}},
			},
		}},
	}))
}

func checkWideStreams(kernel string, profiles []variant) {
	const length = 32768
	initial := make([]byte, length)
	state := uint32(0xea307914)
	for i := range initial {
		state ^= state << 13
		state ^= state >> 17
		state ^= state << 5
		initial[i] = byte(state)
	}
	cases := [][4]uint64{
		{1, 4, 8, 0}, {8200, 23, 4131, 255}, {8200, 23, 4131, 256}, {8200, 23, 4131, 257},
		{25, 25, 8300, 259}, {23, 25, 8300, 259}, {25, 23, 8300, 259}, {24, 24, 24, 259},
		{4096, 8200, 4094, 288}, {4094, 8200, 4096, 288}, {6500, 1600, 1600, 257},
		{length - 4096, 632, 5576, 257}, {632, length - 4096, 5576, 257},
		{632, 5576, length - 4096, 257}, {632, length - 4098, 5576, 256},
		{length - 16*256, 25, 8200, 256}, {8200, 25, length - 16*256, 256},
	}
	for _, args := range cases {
		var expected []byte
		var expectedTrap bool
		for _, v := range profiles {
			memory, err := v.instance.ExportedMemory("memory")
			must(err)
			base := uint64(len(memory.UnsafeBytes()) - length)
			if !v.instance.Write(uint32(base), initial) {
				panic("cannot initialize the wide stream fixture")
			}
			_, err = v.instance.Invoke(kernel, base+args[0], base+args[1], base+args[2], args[3])
			if err != nil {
				var trap *wago.TrapError
				if !errors.As(err, &trap) || trap.Code != wago.TrapLinMemOutOfBounds {
					panic(fmt.Errorf("%s %s %v: %w", v.name, kernel, args, err))
				}
			}
			output, ok := v.instance.Read(uint32(base), length)
			if !ok {
				panic("cannot read the wide stream fixture")
			}
			if v.name == "plain" {
				expected = bytes.Clone(output)
				expectedTrap = err != nil
			} else if expectedTrap != (err != nil) || !bytes.Equal(output, expected) {
				panic(fmt.Errorf("%s %s %v differs from plain SIMD", v.name, kernel, args))
			}
		}
	}
}
