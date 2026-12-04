/* Keccak-f[1600] and the Keccak-256 sponge (rate 136 bytes). Constant-size state on the
 * stack, no allocation, byte-order independent (lanes are assembled little-endian). */
#include "keccak.h"

#include <string.h>

static const uint64_t RC[24] = {
    0x0000000000000001ULL, 0x0000000000008082ULL, 0x800000000000808aULL, 0x8000000080008000ULL,
    0x000000000000808bULL, 0x0000000080000001ULL, 0x8000000080008081ULL, 0x8000000000008009ULL,
    0x000000000000008aULL, 0x0000000000000088ULL, 0x0000000080008009ULL, 0x000000008000000aULL,
    0x000000008000808bULL, 0x800000000000008bULL, 0x8000000000008089ULL, 0x8000000000008003ULL,
    0x8000000000008002ULL, 0x8000000000000080ULL, 0x000000000000800aULL, 0x800000008000000aULL,
    0x8000000080008081ULL, 0x8000000000008080ULL, 0x0000000080000001ULL, 0x8000000080008008ULL,
};
static const unsigned ROT[24] = {1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14, 27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44};
static const unsigned PI[24] = {10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4, 15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1};

static uint64_t rotl(uint64_t x, unsigned n) { return (x << n) | (x >> (64u - n)); }

static void keccakf(uint64_t st[25]) {
    for (unsigned r = 0; r < 24; r++) {
        uint64_t bc[5], t;
        for (unsigned i = 0; i < 5; i++) bc[i] = st[i] ^ st[i + 5] ^ st[i + 10] ^ st[i + 15] ^ st[i + 20];
        for (unsigned i = 0; i < 5; i++) {
            t = bc[(i + 4) % 5] ^ rotl(bc[(i + 1) % 5], 1);
            for (unsigned j = 0; j < 25; j += 5) st[j + i] ^= t;
        }
        t = st[1];
        for (unsigned i = 0; i < 24; i++) {
            unsigned j = PI[i];
            uint64_t tmp = st[j];
            st[j] = rotl(t, ROT[i]);
            t = tmp;
        }
        for (unsigned j = 0; j < 25; j += 5) {
            for (unsigned i = 0; i < 5; i++) bc[i] = st[j + i];
            for (unsigned i = 0; i < 5; i++) st[j + i] ^= (~bc[(i + 1) % 5]) & bc[(i + 2) % 5];
        }
        st[0] ^= RC[r];
    }
}

static void absorb(uint64_t st[25], const uint8_t block[136]) {
    for (unsigned i = 0; i < 17; i++) {
        uint64_t lane = 0;
        for (unsigned b = 0; b < 8; b++) lane |= (uint64_t)block[8 * i + b] << (8 * b);
        st[i] ^= lane;
    }
    keccakf(st);
}

void keccak256(const uint8_t *in, size_t len, uint8_t out[32]) {
    uint64_t st[25] = {0};
    uint8_t block[136];
    while (len >= 136) {
        absorb(st, in);
        in += 136;
        len -= 136;
    }
    memset(block, 0, sizeof block);
    if (len) memcpy(block, in, len);
    block[len] ^= 0x01;
    block[135] ^= 0x80;
    absorb(st, block);
    for (unsigned i = 0; i < 4; i++)
        for (unsigned b = 0; b < 8; b++) out[8 * i + b] = (uint8_t)(st[i] >> (8 * b));
}
