package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"os"
	"path/filepath"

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
	span := spanPlugin()
	spanDigest, err := wago.DefinitionDigest(span.Definition)
	must(err)
	plugins := wago.PluginSet{
		Providers: []wago.PluginProvider{wide.Provider(), span},
		Selections: []wago.PluginSelection{{
			ID: definition.ID, DefinitionDigest: digest, Direct: true,
			Dependencies: map[string]string{},
			Grants: []wago.AuthorityGrant{
				{Name: wago.AuthorityCompilerTypeDefine, Scope: wago.AuthorityScope{Modules: []string{"wide"}}},
				{Name: wago.AuthorityCompilerInstructionDefine, Scope: wago.AuthorityScope{Modules: []string{wide.InstructionModule}}},
			},
		}, {
			ID: spanID, DefinitionDigest: spanDigest, Direct: true,
			Dependencies: map[string]string{},
			Grants: []wago.AuthorityGrant{
				{Name: wago.AuthorityCompilerInstructionDefine, Scope: wago.AuthorityScope{Modules: []string{spanModule}}},
			},
		}},
	}
	must(rt.LoadPlugins(context.Background(), plugins))
	if os.Args[3] == "check" {
		path := filepath.Join(os.Args[1], "span-contract.wasm")
		checkSpanContract(rt, path)
		explicit := wago.NewRuntime(wago.WithRuntimeConfig(wago.NewRuntimeConfig().WithBoundsChecks(wago.BoundsChecksExplicit)))
		defer explicit.Close()
		must(explicit.LoadPlugins(context.Background(), plugins))
		checkSpanContract(explicit, path)
	}
}

func checkSpanContract(rt *wago.Runtime, path string) {
	wasm, err := os.ReadFile(path)
	must(err)
	module, err := rt.Compile(wasm)
	must(err)
	instance, err := rt.Instantiate(context.Background(), module)
	must(err)
	defer instance.Close()
	initial := bytes.Repeat([]byte{0x53, 0xf9, 0xb2, 0x19}, 65536/4)
	// A direct guest can call the import with malformed lengths or unchecked
	// addresses. Verify the plugin itself rejects them before any writes.
	for _, tc := range []struct {
		args [4]uint64
		trap bool
	}{
		{[4]uint64{1024, 4096, 8192, 0}, false},
		{[4]uint64{1024, 4096, 8192, 127}, false},
		{[4]uint64{1024, 4096, 8192, 129}, false},
		{[4]uint64{1024, 95, 8192, 128}, false},
		{[4]uint64{1024, 4096, 8192, 0xffffff80}, false},
		{[4]uint64{65536 - 31, 4096, 8192, 128}, true},
		{[4]uint64{1024, 65536 - 31, 8192, 128}, true},
		{[4]uint64{1024, 4096, 65536 - 31, 128}, true},
		{[4]uint64{1024, 4096, 0xfffffff8, 128}, true},
	} {
		for _, probe := range []string{"probe0", "probe1", "probe2"} {
			if !instance.Write(0, initial) {
				panic("cannot prepare span ABI fixture")
			}
			result, err := instance.Invoke(probe, tc.args[:]...)
			var trap *wago.TrapError
			if tc.trap {
				if !errors.As(err, &trap) || trap.Code != wago.TrapLinMemOutOfBounds {
					panic(fmt.Errorf("span ABI %v: expected an out-of-bounds trap, got %v %v", tc.args, result, err))
				}
			} else if err != nil || len(result) != 1 || result[0] != 0 {
				panic(fmt.Errorf("span ABI %v: expected rejection, got %v %v", tc.args, result, err))
			}
			data, ok := instance.Read(0, uint32(len(initial)))
			if !ok || !bytes.Equal(data, initial) {
				panic(fmt.Errorf("span ABI %v modified memory", tc.args))
			}
		}
	}

	// A 384-byte length uses a full 256-byte tile and the 128-byte tail.
	// Include an exact memory endpoint and a direct, forward-overlapping
	// span to verify the plugin's original 32-byte read-before-write contract.
	for _, tc := range []struct {
		dst, a, b, length int
	}{
		{65536 - 384, 3, 103, 384},
		{257, 251, 399, 256},
	} {
		expected := bytes.Clone(initial)
		for i := 0; i < tc.length; i += 32 {
			var block [32]byte
			for j := 0; j < len(block); j += 2 {
				left := binary.LittleEndian.Uint16(expected[tc.a+i+j:])
				right := binary.LittleEndian.Uint16(expected[tc.b+i+j:])
				binary.LittleEndian.PutUint16(block[j:], left-right)
			}
			copy(expected[tc.dst+i:], block[:])
		}
		distance := tc.length - 32
		args := []uint64{uint64(tc.dst + distance), uint64(tc.a + distance), uint64(tc.b + distance), uint64(tc.length)}
		for _, probe := range []string{"probe0", "probe1", "probe2"} {
			if !instance.Write(0, initial) {
				panic("cannot prepare span ABI fixture")
			}
			result, err := instance.Invoke(probe, args...)
			if err != nil || len(result) != 1 || result[0] != 1 {
				panic(fmt.Errorf("span ABI %s %v: expected success, got %v %v", probe, args, result, err))
			}
			data, ok := instance.Read(0, uint32(len(initial)))
			if !ok || !bytes.Equal(data, expected) {
				panic(fmt.Errorf("span ABI %s %v differs from the ordered oracle", probe, args))
			}
		}
	}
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
		{1, 4, 8, 0}, {8200, 23, 4131, 255}, {8200, 23, 4131, 256}, {8200, 23, 4131, 257}, {8200, 23, 4131, 267},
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
