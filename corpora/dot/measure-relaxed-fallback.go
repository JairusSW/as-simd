package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"os"
	"time"

	"github.com/wago-org/wago"
)

const mib = 1 << 20

func must(err error) {
	if err != nil {
		panic(err)
	}
}

func main() {
	wasm, err := os.ReadFile(os.Args[1])
	must(err)
	runtime := wago.NewRuntime()
	defer runtime.Close()
	module, err := runtime.Compile(wasm)
	must(err)
	instance, err := runtime.Instantiate(context.Background(), module)
	must(err)
	defer instance.Close()
	memory, err := instance.ExportedMemory("memory")
	must(err)
	data := memory.UnsafeBytes()
	seed := uint32(12909)
	for i := range data[:3*mib] {
		seed = seed*1664525 + 1013904223
		data[i] = byte(seed >> 24)
	}

	profiles := []string{"automatic", "pairwise", "splitParity", "splitHalves"}
	print := json.NewEncoder(os.Stdout)
	for _, size := range []int{65536, mib} {
		run := func(name string, dst int) {
			_, err := instance.Invoke("scan_"+name, uint64(dst), 0, mib, 2*mib, uint64(size))
			must(err)
		}
		reference := data[3*mib : 3*mib+size]
		for i, name := range profiles {
			dst := (3 + i) * mib
			run(name, dst)
			if !bytes.Equal(reference, data[dst:dst+size]) {
				panic("wrong result from " + name)
			}
		}
		for offset := 0; offset < size; offset += 4 {
			sum := int32(binary.LittleEndian.Uint32(data[2*mib+offset:]))
			for j := offset; j < offset+4; j++ {
				sum += int32(int8(data[j])) * int32(int8(data[mib+j]))
			}
			if sum != int32(binary.LittleEndian.Uint32(reference[offset:])) {
				panic("wrong signed-byte dot result")
			}
		}
		samples := make(map[string][]float64, len(profiles))
		repetitions := 32 * mib / size
		for sample := 0; sample < 24; sample++ {
			for i := range profiles {
				name := profiles[(sample+i)%len(profiles)]
				start := time.Now()
				for k := 0; k < repetitions; k++ {
					run(name, 3*mib)
				}
				if sample >= 4 {
					samples[name] = append(samples[name], 32/time.Since(start).Seconds())
				}
			}
		}
		must(print.Encode(struct {
			Bytes   int                  `json:"bytes"`
			Samples map[string][]float64 `json:"samples"`
		}{size, samples}))
	}
}
