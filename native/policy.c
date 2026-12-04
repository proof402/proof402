#include "policy.h"

#include <string.h>

#include "keccak.h"

const char *const POLICY_FIELD_NAMES[POLICY_FIELDS] = {"version", "chainId", "buyer", "seller", "verifier", "target", "invariantId", "maxAmount", "deadline", "salt"};

/* Length of s, stopping at max (C11 has no strnlen). */
static size_t blen(const char *s, size_t max) {
    size_t n = 0;
    while (n < max && s[n]) n++;
    return n;
}

static int hexval(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

/* Exactly 2*n hex digits after "0x", right-aligned in out[32]. */
static int parse_fixed_hex(const char *s, size_t n, uint8_t out[32], const char **why) {
    if (s[0] != '0' || (s[1] != 'x' && s[1] != 'X')) return *why = "expected 0x-prefixed hex", -1;
    s += 2;
    size_t digits = blen(s, 2 * n + 1);
    if (digits != 2 * n) return *why = (n == 20 ? "an address is 0x followed by 40 hex digits" : "expected 0x followed by 64 hex digits"), -1;
    memset(out, 0, 32);
    for (size_t i = 0; i < n; i++) {
        int hi = hexval(s[2 * i]), lo = hexval(s[2 * i + 1]);
        if (hi < 0 || lo < 0) return *why = "not a hex digit", -1;
        out[32 - n + i] = (uint8_t)(hi << 4 | lo);
    }
    return 0;
}

int parse_uint(const char *s, unsigned bits, uint8_t out[32], const char **why) {
    memset(out, 0, 32);
    if (!s || !*s) return *why = "empty", -1;
    if (s[0] == '0' && (s[1] == 'x' || s[1] == 'X')) {
        s += 2;
        size_t digits = blen(s, 65);
        if (digits == 0) return *why = "no hex digits after 0x", -1;
        if (digits > 64) return *why = "more than 256 bits", -1;
        for (size_t i = 0; i < digits; i++) {
            int v = hexval(s[digits - 1 - i]);
            if (v < 0) return *why = "not a hex digit", -1;
            out[31 - i / 2] |= (uint8_t)(v << (4 * (i % 2)));
        }
    } else {
        size_t digits = blen(s, 80);
        if (digits > 78) return *why = "more than 256 bits", -1;
        for (size_t i = 0; i < digits; i++) {
            if (s[i] < '0' || s[i] > '9') return *why = "not a decimal digit", -1;
            unsigned carry = (unsigned)(s[i] - '0');
            for (int b = 31; b >= 0; b--) { /* out = out * 10 + digit */
                unsigned v = (unsigned)out[b] * 10u + carry;
                out[b] = (uint8_t)v;
                carry = v >> 8;
            }
            if (carry) return *why = "more than 256 bits", -1;
        }
    }
    for (unsigned b = 0; b < 32 - bits / 8; b++)
        if (out[b]) return *why = (bits == 16 ? "does not fit in uint16" : bits == 64 ? "does not fit in uint64" : "more than 256 bits"), -1;
    return 0;
}

int policy_encode(const char *const f[POLICY_FIELDS], uint8_t out[POLICY_ENCODED_LEN], const char **why) {
    static const unsigned kind[POLICY_FIELDS] = {16, 64, 160, 160, 160, 160, 32, 256, 64, 256}; /* 160 = address, 32 = bytes32 */
    const char *dummy;
    if (!why) why = &dummy;
    for (int i = 0; i < POLICY_FIELDS; i++) {
        uint8_t *w = out + 32 * i;
        int rc;
        if (!f[i]) {
            *why = "missing";
            return i + 1;
        }
        if (kind[i] == 160) rc = parse_fixed_hex(f[i], 20, w, why);
        else if (kind[i] == 32) rc = parse_fixed_hex(f[i], 32, w, why);
        else rc = parse_uint(f[i], kind[i], w, why);
        if (rc) return i + 1;
    }
    return 0;
}

int policy_hash(const char *const f[POLICY_FIELDS], uint8_t hash[32], const char **why) {
    uint8_t enc[POLICY_ENCODED_LEN];
    int rc = policy_encode(f, enc, why);
    if (rc) return rc;
    keccak256(enc, sizeof enc, hash);
    return 0;
}
