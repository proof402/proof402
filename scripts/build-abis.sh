#!/bin/bash
# Generate committed ABI JSONs from Foundry artifacts.
# Source of truth is the Solidity in contracts/src — regenerate after any interface change:
#   scripts/build-abis.sh
set -euo pipefail
cd "$(dirname "$0")/../contracts"
mkdir -p abis
for c in Veri402Escrow VaultExploitVerifier ChallengeVault ChallengeVaultFactory ChallengeCoin MockUSDC; do
  forge inspect "$c" abi > "abis/$c.json"
done
echo "wrote ABIs to contracts/abis/: $(ls abis | tr '\n' ' ')"
