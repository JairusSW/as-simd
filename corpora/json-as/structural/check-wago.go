package main

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"unicode/utf16"

	"github.com/wago-org/wago"
)

func must(err error) {
	if err != nil {
		panic(err)
	}
}

func main() {
	if len(os.Args) < 3 {
		panic("usage: check-wago WASM_DIR FIXTURE...")
	}
	root := os.Args[1]
	profiles := []string{"x64-wago-native", "x64-wago-words"}
	rt := wago.NewRuntime()
	defer rt.Close()
	for _, name := range profiles {
		wasm, err := os.ReadFile(filepath.Join(root, name+".wasm"))
		must(err)
		module, err := rt.Compile(wasm)
		must(err)
		imports := wago.NewImports()
		imports.HostFunc("env", "abort", func(_ wago.Caller, _ wago.HostCall) { panic("AssemblyScript abort") }).Params(wago.ValI32, wago.ValI32, wago.ValI32, wago.ValI32)
		instance, err := rt.Instantiate(context.Background(), module, wago.WithImports(imports))
		must(err)
		for _, filename := range os.Args[2:] {
			input, err := os.ReadFile(filename)
			must(err)
			if !json.Valid(input) {
				panic("invalid fixture")
			}
			units := utf16.Encode([]rune(string(input)))
			bytes := make([]byte, 2*len(units))
			for i, u := range units {
				binary.LittleEndian.PutUint16(bytes[2*i:], u)
			}
			ptr, err := instance.Invoke("__new", uint64(len(bytes)+16), 1)
			must(err)
			pin, err := instance.Invoke("__pin", ptr[0])
			must(err)
			pinned := pin[0]
			start := pinned + 3
			if !instance.Write(uint32(start), bytes) {
				panic("fixture write failed")
			}
			end, err := instance.Invoke("scan", start, uint64(len(bytes)))
			must(err)
			if end[0] != start+uint64(len(bytes)) {
				panic(fmt.Sprintf("%s returned %d bytes for %s, want %d", name, end[0]-start, filename, len(bytes)))
			}
			_, err = instance.Invoke("__unpin", pinned)
			must(err)
			fmt.Println(name, filepath.Base(filename), len(bytes))
		}
		instance.Close()
	}
}
