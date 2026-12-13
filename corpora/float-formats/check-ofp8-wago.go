package main

import (
	"context"
	"encoding/binary"
	"fmt"
	"os"

	"github.com/wago-org/wago"
)

const codes = 1 << 16

func must(err error) {
	if err != nil {
		panic(err)
	}
}

func main() {
	if len(os.Args) < 3 {
		panic("usage: check-ofp8-wago VECTORS WASM...")
	}
	want, err := os.ReadFile(os.Args[1])
	must(err)
	if len(want) != 8*codes {
		panic("expected eight OFP8 conversion tables")
	}
	input := make([]byte, 2*codes)
	for i := 0; i < codes; i++ {
		binary.LittleEndian.PutUint16(input[2*i:], uint16(i))
	}
	rt := wago.NewRuntime()
	defer rt.Close()
	for _, path := range os.Args[2:] {
		checkModule(rt, path, input, want)
		fmt.Printf("%s matched all %d OFP8 conversion bytes on Wago\n", path, len(want))
	}
}

func checkModule(rt *wago.Runtime, path string, input, want []byte) {
	wasm, err := os.ReadFile(path)
	must(err)
	module, err := rt.Compile(wasm)
	must(err)
	imports := wago.NewImports()
	imports.HostFunc("env", "abort", func(_ wago.Caller, call wago.HostCall) {
		panic(fmt.Sprintf("AssemblyScript abort at line %d, column %d", call.I32(2), call.I32(3)))
	}).Params(wago.ValI32, wago.ValI32, wago.ValI32, wago.ValI32)
	instance, err := rt.Instantiate(context.Background(), module, wago.WithImports(imports))
	must(err)
	defer instance.Close()
	base, err := instance.Invoke("__new", 3*codes+16, 1)
	must(err)
	_, err = instance.Invoke("__pin", base[0])
	must(err)
	src := base[0] + 1
	dst := src + 2*codes + 2
	if !instance.Write(uint32(src), input) {
		panic("cannot write input")
	}

	row := 0
	for _, source := range []uint64{5, 6} {
		for _, format := range []uint64{3, 4} {
			for _, saturate := range []uint64{1, 0} {
				_, err := instance.Invoke("__setArgumentsLength", 6)
				must(err)
				_, err = instance.Invoke("convertFloat16BufferToFP8", dst, src, codes, source, format, saturate)
				must(err)
				actual, ok := instance.Read(uint32(dst), codes)
				if !ok {
					panic("cannot read output")
				}
				for i, byte := range actual {
					if expected := want[row*codes+i]; byte != expected {
						panic(fmt.Sprintf("%s source %d format %d saturation %d code %#04x: got %#02x, want %#02x",
							path, source, format, saturate, i, byte, expected))
					}
				}
				row++
			}
		}
	}
}
