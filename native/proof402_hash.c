/* proof402-hash: the Proof402 terms hash, with no dependencies.
 *
 *   proof402-hash <version> <chainId> <buyer> <seller> <verifier> <target> <invariantId> <maxAmount> <deadline> <salt>
 *       prints keccak256(abi.encode(policy)), the hash the escrow stores for a task
 *   proof402-hash --batch     one policy per stdin line (10 fields, spaces between)
 *   proof402-hash --keccak    one 0x-hex byte string per stdin line → its keccak-256
 *
 * Exit status 0 when every input was valid, 1 otherwise, 2 on usage errors. */
#include <stdio.h>
#include <string.h>

#include "keccak.h"
#include "policy.h"

#define LINE_MAX_BYTES 4096

static void print_hex(const uint8_t *b, size_t n) {
    static const char d[] = "0123456789abcdef";
    char s[2 * 32 + 3];
    s[0] = '0';
    s[1] = 'x';
    for (size_t i = 0; i < n; i++) {
        s[2 + 2 * i] = d[b[i] >> 4];
        s[3 + 2 * i] = d[b[i] & 15];
    }
    s[2 + 2 * n] = 0;
    puts(s);
}

static int one(const char *const f[POLICY_FIELDS]) {
    uint8_t h[32];
    const char *why = "";
    int bad = policy_hash(f, h, &why);
    if (bad) {
        printf("error: %s: %s\n", POLICY_FIELD_NAMES[bad - 1], why);
        return 1;
    }
    print_hex(h, 32);
    return 0;
}

/* Reads one line; returns 0 at EOF, -1 for an over-long line (consumed and refused). */
static int read_line(char *buf, size_t cap) {
    if (!fgets(buf, (int)cap, stdin)) return 0;
    size_t n = strlen(buf);
    if (n && buf[n - 1] == '\n') {
        buf[--n] = 0;
        if (n && buf[n - 1] == '\r') buf[--n] = 0;
        return 1;
    }
    if (feof(stdin)) return 1;
    int c;
    while ((c = getchar()) != EOF && c != '\n') {
    }
    return -1;
}

static int batch(void) {
    static char line[LINE_MAX_BYTES];
    int status = 0, r;
    while ((r = read_line(line, sizeof line)) != 0) {
        if (r < 0) {
            puts("error: line too long");
            status = 1;
            continue;
        }
        const char *f[POLICY_FIELDS + 1] = {0};
        int n = 0;
        for (char *tok = strtok(line, " \t"); tok; tok = strtok(NULL, " \t")) {
            if (n == POLICY_FIELDS) {
                n++;
                break;
            }
            f[n++] = tok;
        }
        if (n != POLICY_FIELDS) {
            printf("error: expected %d fields, got %s%d\n", POLICY_FIELDS, n > POLICY_FIELDS ? "more than " : "", n > POLICY_FIELDS ? POLICY_FIELDS : n);
            status = 1;
            continue;
        }
        status |= one(f);
    }
    return status;
}

static int keccak_lines(void) {
    static char line[LINE_MAX_BYTES];
    static uint8_t bytes[LINE_MAX_BYTES / 2];
    int status = 0, r;
    while ((r = read_line(line, sizeof line)) != 0) {
        size_t n = strlen(line);
        if (r < 0 || n < 2 || line[0] != '0' || line[1] != 'x' || n % 2) {
            puts("error: expected 0x and an even number of hex digits");
            status = 1;
            continue;
        }
        size_t m = (n - 2) / 2;
        int ok = 1;
        for (size_t i = 0; i < m && ok; i++) {
            unsigned v;
            if (sscanf(line + 2 + 2 * i, "%2x", &v) != 1 || !strchr("0123456789abcdefABCDEF", line[3 + 2 * i]) || !strchr("0123456789abcdefABCDEF", line[2 + 2 * i])) ok = 0;
            else bytes[i] = (uint8_t)v;
        }
        if (!ok) {
            puts("error: not hex");
            status = 1;
            continue;
        }
        uint8_t h[32];
        keccak256(bytes, m, h);
        print_hex(h, 32);
    }
    return status;
}

int main(int argc, char **argv) {
    if (argc == 2 && strcmp(argv[1], "--batch") == 0) return batch();
    if (argc == 2 && strcmp(argv[1], "--keccak") == 0) return keccak_lines();
    if (argc == POLICY_FIELDS + 1) return one((const char *const *)(argv + 1));
    fprintf(stderr,
            "usage: proof402-hash <version> <chainId> <buyer> <seller> <verifier> <target> <invariantId> <maxAmount> <deadline> <salt>\n"
            "       proof402-hash --batch   (one policy per stdin line)\n"
            "       proof402-hash --keccak  (one 0x-hex string per stdin line)\n");
    return 2;
}
