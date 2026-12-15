package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"time"

	"github.com/wago-org/wago"
)

type fixture struct {
	Size       int
	Plain      string
	Seal       string
	Ciphertext []byte
	Tag        string
}

type variant struct {
	profile, digest string
	instance        *wago.Instance
	pointers        map[string]uint32
}

func must(err error) {
	if err != nil {
		panic(err)
	}
}

func data(length, seed int) []byte {
	out := make([]byte, length)
	for i := range out {
		out[i] = byte((i*29 + (i >> 4) + seed) % 251)
	}
	return out
}

func (v variant) put(name string, data []byte) {
	if !v.instance.Write(v.pointers[name], data) {
		panic("cannot write " + name)
	}
}

func (v variant) get(name string, size int) []byte {
	bytes, ok := v.instance.Read(v.pointers[name], uint32(size))
	if !ok {
		panic("cannot read " + name)
	}
	return bytes
}

func (v variant) run(method string, length int) {
	_, err := v.instance.Invoke(method, 1, 1, uint64(length), uint64(length), 32)
	must(err)
}

func (v variant) auth(length int) {
	_, err := v.instance.Invoke("poly1305Init")
	must(err)
	_, err = v.instance.Invoke("poly1305Update", uint64(length))
	must(err)
	_, err = v.instance.Invoke("poly1305Digest")
	must(err)
}

func main() {
	if len(os.Args) < 5 || len(os.Args) > 6 || (os.Args[3] != "forward" && os.Args[3] != "reverse" && os.Args[3] != "check") {
		panic("usage: aead-wago WASM_DIR ORACLE forward|reverse|check WAGO_REVISION [manual|auto|pipeline|tails|seal|dispatch|groups[-tuned]|auth[-tuned]]")
	}
	dir, order, revision := os.Args[1], os.Args[3], os.Args[4]
	profiles := []string{"stock", "plain-simd", "control", "words", "scalar-words", "simd4", "words4"}
	if len(os.Args) == 6 && os.Args[5] == "auto" {
		profiles = []string{"stock", "simd4", "words4", "scalar-words", "auto-stream", "auto-both"}
	}
	if len(os.Args) == 6 && os.Args[5] == "pipeline" {
		profiles = []string{"auto-both", "open-serial", "open-interleave"}
	}
	if len(os.Args) == 6 && os.Args[5] == "tails" {
		profiles = []string{"auto-both", "open-interleave", "open-interleave-tail"}
	}
	if len(os.Args) == 6 && os.Args[5] == "seal" {
		profiles = []string{"open-interleave-tail", "seal-serial", "seal-interleave"}
	}
	if len(os.Args) == 6 && os.Args[5] == "dispatch" {
		profiles = []string{"auto-both", "aead-inner", "aead-guard", "aead-copy"}
	}
	if len(os.Args) == 6 && os.Args[5] == "groups" {
		profiles = []string{"groups-legacy", "groups-split", "groups-pair"}
	}
	if len(os.Args) == 6 && os.Args[5] == "groups-x64" {
		profiles = []string{"stock", "simd4", "words4", "auto-both", "aead-serial", "groups-legacy", "groups-split", "groups-pair", "groups-row2"}
	}
	if len(os.Args) == 6 && os.Args[5] == "groups-x64-tuned" {
		profiles = []string{"stock", "simd4", "aead-serial", "groups-split", "groups-row2", "groups-selected"}
	}
	if len(os.Args) == 6 && os.Args[5] == "groups-tuned" {
		profiles = []string{"groups-legacy", "groups-selected"}
	}
	auth := len(os.Args) == 6 && (os.Args[5] == "auth" || os.Args[5] == "auth-tuned")
	operations := []string{"seal", "open"}
	if auth {
		profiles = []string{"stock", "scalar-words", "scalar-pair"}
		if os.Args[5] == "auth-tuned" {
			profiles = []string{"scalar-words", "scalar-selected"}
		}
		operations = []string{"auth"}
	}
	if order == "reverse" {
		slices.Reverse(profiles)
	}
	rt := wago.NewRuntime()
	defer rt.Close()
	imports := wago.NewImports()
	imports.HostFunc("env", "abort", func(_ wago.Caller, call wago.HostCall) {
		panic(fmt.Sprintf("AssemblyScript abort at %d:%d", call.I32(2), call.I32(3)))
	}).Params(wago.ValI32, wago.ValI32, wago.ValI32, wago.ValI32)
	var variants []variant
	for _, profile := range profiles {
		wasm, err := os.ReadFile(filepath.Join(dir, profile+".wasm"))
		must(err)
		module, err := rt.Compile(wasm)
		if err != nil {
			panic(fmt.Errorf("%s: %w", profile, err))
		}
		instance, err := rt.Instantiate(context.Background(), module, wago.WithImports(imports))
		must(err)
		defer instance.Close()
		v := variant{profile, fmt.Sprintf("%x", sha256.Sum256(wasm)), instance, make(map[string]uint32)}
		names := []string{"key", "nonce", "aad", "input", "output", "mac"}
		if auth {
			names = []string{"polyKey", "polyInput", "mac"}
		}
		for _, name := range names {
			ptr, err := instance.Invoke(name + "Ptr")
			must(err)
			v.pointers[name] = uint32(ptr[0])
		}
		if auth {
			v.put("polyKey", data(32, 14))
		} else {
			v.put("key", data(32, 14))
			v.put("nonce", data(12, 15))
			v.put("aad", data(32, 16))
		}
		variants = append(variants, v)
	}

	file, err := os.Open(os.Args[2])
	must(err)
	defer file.Close()
	in, out := json.NewDecoder(file), json.NewEncoder(os.Stdout)
	for {
		var test fixture
		err := in.Decode(&test)
		if err == io.EOF {
			break
		}
		must(err)
		for _, operation := range operations {
			input, wanted := data(test.Size, 13), test.Seal
			if operation == "open" {
				input, wanted = test.Ciphertext, test.Plain
			}
			method := operation + "Update"
			for _, v := range variants {
				if auth {
					v.put("polyInput", input)
					v.auth(test.Size)
				} else {
					v.put("input", input)
					v.run(method, test.Size)
				}
				if (!auth && fmt.Sprintf("%x", sha256.Sum256(v.get("output", test.Size))) != wanted) ||
					hex.EncodeToString(v.get("mac", 16)) != test.Tag {
					panic(fmt.Sprintf("%s %s failed for %d bytes", v.profile, operation, test.Size))
				}
			}
			if order == "check" {
				continue
			}

			calls := (2097152 + test.Size - 1) / test.Size
			samples := make([][]int64, len(variants))
			for round := 0; round < 11; round++ {
				for i := range variants {
					index := (i + round) % len(variants)
					start := time.Now()
					if auth {
						for j := 0; j < calls; j++ {
							variants[index].auth(test.Size)
						}
					} else {
						for j := 0; j < calls; j++ {
							variants[index].run(method, test.Size)
						}
					}
					if round >= 2 {
						samples[index] = append(samples[index], time.Since(start).Nanoseconds())
					}
				}
			}
			for i, v := range variants {
				ordered := slices.Clone(samples[i])
				slices.Sort(ordered)
				must(out.Encode(map[string]any{
					"profile": v.profile, "sha256": v.digest, "order": order, "size": test.Size,
					"operation": operation, "calls": calls, "samplesNS": samples[i], "medianNS": ordered[4],
					"arch": runtime.GOARCH, "go": runtime.Version(), "wagoRevision": revision,
				}))
			}
		}
	}
	if order == "check" {
		fmt.Println("Wago ciphertext, plaintext, and Poly1305 tags matched OpenSSL.")
	}
}
