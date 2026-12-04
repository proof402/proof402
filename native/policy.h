/* Proof402 policy hash: keccak256(abi.encode(Policy)), the terms hash the escrow stores.
 *
 *   struct Policy { uint16 version; uint64 chainId; address buyer; address seller;
 *                   address verifier; address target; bytes32 invariantId;
 *                   uint256 maxAmount; uint64 deadline; uint256 salt; }
 *
 * Every field is static, so abi.encode is ten 32-byte big-endian words. */
#ifndef PROOF402_POLICY_H
#define PROOF402_POLICY_H
#include <stdint.h>

#define POLICY_FIELDS 10
#define POLICY_ENCODED_LEN (POLICY_FIELDS * 32)

/* Parses the ten fields as text (decimal or 0x-hex integers; 0x + 40 hex for addresses;
 * 0x + 64 hex for invariantId) into the ABI encoding. On error returns the 1-based index
 * of the bad field and sets *why; returns 0 on success. Never reads past each string's
 * terminating NUL. */
int policy_encode(const char *const fields[POLICY_FIELDS], uint8_t out[POLICY_ENCODED_LEN], const char **why);

/* policy_encode then keccak256. */
int policy_hash(const char *const fields[POLICY_FIELDS], uint8_t hash[32], const char **why);

/* Integer parsing exposed for tests: bits is 16, 64 or 256. */
int parse_uint(const char *s, unsigned bits, uint8_t out[32], const char **why);

extern const char *const POLICY_FIELD_NAMES[POLICY_FIELDS];

#endif
