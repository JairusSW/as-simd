#include <stdint.h>
#include <stdio.h>
#include <string.h>

#include "softfloat.h"

/* Read and write little-endian interchange bits without host float arithmetic. */
int main(int argc, char **argv) {
    if (argc != 2) return 2;
    unsigned width;
    if (strcmp(argv[1], "decodeFloats") == 0) width = 2;
    else if (strcmp(argv[1], "encodeFloats") == 0) width = 4;
    else if (strcmp(argv[1], "checkFloat64Codes") == 0) width = 8;
    else return 2;

    softfloat_roundingMode = softfloat_round_near_even;
    const unsigned resultWidth = width == 2 ? 4 : 2;
    uint8_t bytes[8];
    size_t count;
    while ((count = fread(bytes, 1, width, stdin)) == width) {
        uint64_t input = 0;
        for (unsigned i = 0; i < width; ++i) input |= (uint64_t)bytes[i] << (8 * i);
        uint32_t output;
        if (width == 2) output = f16_to_f32((float16_t){(uint16_t)input}).v;
        else if (width == 4) output = f32_to_f16((float32_t){(uint32_t)input}).v;
        else output = f64_to_f16((float64_t){input}).v;
        for (unsigned i = 0; i < resultWidth; ++i) bytes[i] = (uint8_t)(output >> (8 * i));
        if (fwrite(bytes, 1, resultWidth, stdout) != resultWidth) return 1;
    }
    return count != 0 || ferror(stdin) || fflush(stdout) == EOF;
}
