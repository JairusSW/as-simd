#include <cstdint>
#include <node_api.h>
#include "simdutf.h"

static napi_value run(napi_env env, napi_callback_info info) {
  size_t argc = 5;
  napi_value args[5];
  void *input, *output;
  size_t bytes, capacity;
  uint32_t count;
  bool decode, validate;
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc != 5 ||
      napi_get_buffer_info(env, args[0], &input, &bytes) != napi_ok ||
      napi_get_buffer_info(env, args[1], &output, &capacity) != napi_ok ||
      napi_get_value_uint32(env, args[2], &count) != napi_ok ||
      napi_get_value_bool(env, args[3], &decode) != napi_ok ||
      napi_get_value_bool(env, args[4], &validate) != napi_ok ||
      capacity / 2 < bytes || (!decode && bytes % 2) ||
      reinterpret_cast<uintptr_t>(decode ? output : input) % alignof(char16_t)) {
    napi_throw_type_error(env, nullptr, "Expected aligned input and output buffers and a valid conversion");
    return nullptr;
  }
  uint64_t total = 0;
  if (decode) {
    const auto *from = static_cast<const char *>(input);
    auto *to = static_cast<char16_t *>(output);
    const auto convert = validate
      ? static_cast<size_t (*)(const char *, size_t, char16_t *)>(simdutf::convert_utf8_to_utf16le)
      : static_cast<size_t (*)(const char *, size_t, char16_t *)>(simdutf::convert_valid_utf8_to_utf16le);
    for (uint32_t i = 0; i < count; ++i) total += convert(from, bytes, to);
  } else {
    const auto *from = static_cast<const char16_t *>(input);
    auto *to = static_cast<char *>(output);
    const auto convert = validate
      ? static_cast<size_t (*)(const char16_t *, size_t, char *)>(simdutf::convert_utf16le_to_utf8)
      : static_cast<size_t (*)(const char16_t *, size_t, char *)>(simdutf::convert_valid_utf16le_to_utf8);
    for (uint32_t i = 0; i < count; ++i) total += convert(from, bytes / 2, to);
  }
  napi_value result;
  napi_create_double(env, static_cast<double>(total), &result);
  return result;
}

NAPI_MODULE_INIT() {
  napi_value callback, backend;
  napi_create_function(env, "run", NAPI_AUTO_LENGTH, run, nullptr, &callback);
  napi_set_named_property(env, exports, "run", callback);
  const auto name = simdutf::get_active_implementation()->name();
  napi_create_string_utf8(env, name.data(), name.size(), &backend);
  napi_set_named_property(env, exports, "backend", backend);
  return exports;
}
