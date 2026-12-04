/* libFuzzer target (Linux CI: make fuzz). Splits the input into ten NUL-terminated fields
 * and runs the parser and hash; ASan/UBSan report any out-of-bounds read or overflow. */
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "policy.h"

int LLVMFuzzerTestOneInput(const uint8_t *data, size_t size) {
    char *buf = malloc(size + 1);
    if (!buf) return 0;
    memcpy(buf, data, size);
    buf[size] = 0;
    const char *f[POLICY_FIELDS];
    char *p = buf;
    for (int i = 0; i < POLICY_FIELDS; i++) {
        f[i] = p;
        char *sep = strchr(p, '|');
        if (sep) {
            *sep = 0;
            p = sep + 1;
        } else {
            p += strlen(p);
        }
    }
    uint8_t h[32];
    const char *why;
    (void)policy_hash(f, h, &why);
    free(buf);
    return 0;
}
