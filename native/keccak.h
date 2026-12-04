/* Keccak-256 as Ethereum uses it (original Keccak padding 0x01, not SHA-3's 0x06). */
#ifndef PROOF402_KECCAK_H
#define PROOF402_KECCAK_H
#include <stddef.h>
#include <stdint.h>

void keccak256(const uint8_t *in, size_t len, uint8_t out[32]);

#endif
