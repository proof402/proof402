/* Unit tests, built with AddressSanitizer and UndefinedBehaviorSanitizer (make test). */
#include <stdio.h>
#include <string.h>

#include "keccak.h"
#include "policy.h"

static int failures;
#define CHECK(c, ...)                         \
    do {                                      \
        if (!(c)) {                           \
            failures++;                       \
            printf("FAIL %s:%d: ", __FILE__, __LINE__); \
            printf(__VA_ARGS__);              \
            putchar('\n');                    \
        }                                     \
    } while (0)

static void hex(const uint8_t *b, size_t n, char *out) {
    static const char d[] = "0123456789abcdef";
    for (size_t i = 0; i < n; i++) {
        out[2 * i] = d[b[i] >> 4];
        out[2 * i + 1] = d[b[i] & 15];
    }
    out[2 * n] = 0;
}

static void keccak_is(const char *msg, size_t len, const char *want) {
    uint8_t h[32];
    char s[65];
    keccak256((const uint8_t *)msg, len, h);
    hex(h, 32, s);
    CHECK(strcmp(s, want) == 0, "keccak(%zu bytes) = %s, want %s", len, s, want);
}

int main(void) {
    /* Keccak-256 (Ethereum) vectors. */
    keccak_is("", 0, "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470");
    keccak_is("abc", 3, "4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45");
    keccak_is("eth", 3, "4f5b812789fc606be1b3b16908db13fc7a9adf7ca72641f84d75b47069d3d7f0");
    /* Block boundaries (rate 136): 135, 136 and 137 bytes are checked against go-ethereum in
     * the differential test; here they must at least differ from each other and be stable. */
    {
        uint8_t buf[300], a[32], b[32], c[32], a2[32];
        memset(buf, 'a', sizeof buf);
        keccak256(buf, 135, a);
        keccak256(buf, 136, b);
        keccak256(buf, 137, c);
        keccak256(buf, 135, a2);
        CHECK(memcmp(a, b, 32) && memcmp(b, c, 32) && !memcmp(a, a2, 32), "block boundary hashes");
    }

    /* The golden policy (policy/golden/policy.json; Solidity, TS, browser and Haskell agree). */
    const char *golden[POLICY_FIELDS] = {"1", "31337",
        "0x0000000000000000000000000000000000000001", "0x0000000000000000000000000000000000000002",
        "0x0000000000000000000000000000000000000003", "0x0000000000000000000000000000000000000004",
        "0xbeef00000000000000000000000000000000000000000000000000000000beef", "5000000", "1764822000", "42"};
    uint8_t h[32];
    char s[65];
    const char *why = NULL;
    CHECK(policy_hash(golden, h, &why) == 0, "golden rejected: %s", why);
    hex(h, 32, s);
    CHECK(strcmp(s, "05e2731b95c82a25bde635cd6713c66ef617002af2c14678cf779e45275a4a3a") == 0, "golden = %s", s);

    /* Hex and decimal spellings of the same numbers give the same hash. */
    const char *hexy[POLICY_FIELDS];
    memcpy(hexy, golden, sizeof hexy);
    hexy[1] = "0x7a69";
    hexy[7] = "0x4C4B40";
    hexy[9] = "0x000000000000000000000000000000000000000000000000000000000000002a";
    uint8_t h2[32];
    CHECK(policy_hash(hexy, h2, &why) == 0 && memcmp(h, h2, 32) == 0, "hex spelling differs");

    /* Field limits: each must be refused with the right field index. */
    struct { int field; const char *value; } bad[] = {
        {1, "65536"}, {1, "-1"}, {1, ""}, {1, "1 "}, {1, "+1"}, {2, "18446744073709551616"}, {2, "0x"},
        {3, "0x01"}, {3, "0x00000000000000000000000000000000000000001"}, {3, "0xg000000000000000000000000000000000000001"},
        {3, "0000000000000000000000000000000000000001"}, {7, "0xbeef"},
        {8, "115792089237316195423570985008687907853269984665640564039457584007913129639936"},
        {8, "0x10000000000000000000000000000000000000000000000000000000000000000"}, {9, "1e9"}, {10, "4.2"},
    };
    for (size_t i = 0; i < sizeof bad / sizeof bad[0]; i++) {
        const char *f[POLICY_FIELDS];
        memcpy(f, golden, sizeof f);
        f[bad[i].field - 1] = bad[i].value;
        int rc = policy_hash(f, h2, &why);
        CHECK(rc == bad[i].field, "%s=%s: rc %d", POLICY_FIELD_NAMES[bad[i].field - 1], bad[i].value, rc);
    }
    /* Largest values are accepted. */
    {
        const char *f[POLICY_FIELDS];
        memcpy(f, golden, sizeof f);
        f[0] = "65535";
        f[1] = "18446744073709551615";
        f[7] = "115792089237316195423570985008687907853269984665640564039457584007913129639935";
        f[9] = "0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff";
        CHECK(policy_hash(f, h2, &why) == 0, "max values refused: %s", why);
    }
    /* A missing field is reported, never dereferenced. */
    {
        const char *f[POLICY_FIELDS];
        memcpy(f, golden, sizeof f);
        f[4] = NULL;
        CHECK(policy_hash(f, h2, &why) == 5, "NULL field");
    }

    if (failures) {
        printf("%d failure(s)\n", failures);
        return 1;
    }
    puts("native: all tests pass");
    return 0;
}
