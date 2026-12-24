#pragma once
#include <stdint.h>

uint32_t pa_version(void);
// Provide an exclusive buffer with len initialized bytes and capacity bytes of
// writable space. Negative sizes identify a fixed UTF-8 diagnostic.
int32_t pa_invoke(uint32_t action, uint8_t *buffer, uint32_t len, uint32_t capacity);
