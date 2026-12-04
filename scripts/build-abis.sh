#!/bin/bash
# Generate committed ABI JSONs from Foundry artifacts.
# Source of truth is the Solidity in contracts/src — regenerate after any interface change:
#   scripts/build-abis.sh
set -euo pipefail
cd "$(dirname "$0")/../contracts"
mkdir -p abis bytecode
forge build --quiet
for c in Proof402Escrow Proof402X402Intake VaultExploitVerifier ChallengeVault ChallengeVaultFactory ChallengeCoin MockUSDC; do
  # forge inspect renders ABIs as tables in this toolchain version; use the raw
  # build artifact's abi field directly (deterministic, machine-readable).
  jq '.abi' "out/$c.sol/$c.json" > "abis/$c.json"
  forge inspect "$c" bytecode > "bytecode/$c.bin"
done
echo "wrote ABIs to contracts/abis/ and bytecode to contracts/bytecode/: $(ls abis | tr '\n' ' ')"
