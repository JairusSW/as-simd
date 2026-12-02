"""Compute the test digest using the system xxHash library."""
import ctypes
import ctypes.util
import hashlib
import struct

lib = ctypes.CDLL(ctypes.util.find_library("xxhash"))
lib.XXH64.argtypes = [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_uint64]
lib.XXH64.restype = ctypes.c_uint64
data = bytes(((i * 71) ^ (i >> 3)) & 255 for i in range(8192))
digest = hashlib.sha256()
for length in [*range(193), 255, 256, 257, 4095, 4096, 4097]:
    for offset in [0, 1, 7]:
        for seed in [0, 0xfedcba9876543210]:
            value = lib.XXH64(data[offset:], length, seed)
            digest.update(struct.pack("<Q", value))
print(digest.hexdigest())
