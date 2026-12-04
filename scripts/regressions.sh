#!/usr/bin/env bash
# Runs only the regression tests: each pins a defect that was found and fixed, so it
# cannot come back. The full suites (scripts/test-all.sh) include them too; this run
# names them, and fails if any selector matches no test (a renamed test must be updated
# here, not silently dropped). The catalogue, defect by defect: docs/ARCHITECTURE.md §12.
set -uo pipefail
cd "$(dirname "$0")/.."

GO_TESTS=(
  TestRollbackRewindsCursorAtomically   # a rollback left the cursor past the gap
  TestIngestNotAReorg                   # a lagging node or failed header read was treated as a reorg
  TestIngestRefusesDeepRollback         # a bad RPC answer could wipe the index
  TestIngestRollsBackARealReorg         # the fix must still roll back real reorgs
  TestEdgeIgnoresForgedClientHeaders    # X-Forwarded-For let one client dodge rate limits
  TestHubNeverBlocksOnASlowClient       # one slow SSE client stalled the publisher
  TestAgentsTwoWayNameRule              # a claimed name was shown without checking it back
  TestCCIPReadResolvesThroughGateway    # CCIP-Read must refuse a lookup from another contract
  TestTaskFilters                       # filters must not change the unfiltered listing
  TestAPIAnswersAreSigned               # the keys file was not readable cross-origin
  TestGzipAnswersDecompressToSignedBytes # pooled compressors must not mix answers
  TestMCPErrorsMirrorAPI                # /x402 without a seller served the site's HTML
  TestReadDocMissingFile                # read_doc on a missing file read a nil entry
  TestMCPHeistUsesTheGuard              # the MCP heist must hit the caller's own limit
)
FORGE_TESTS=(
  test_ensip10Resolve                              # names did not resolve through the Basenames gateway
  test_Fact3_gasHoggingVerifierIsNeutral           # a verifier burning gas must not capture or brick a task
  test_gasStarvedAttemptRevertsLoudlyAndRecordsNothing
  test_replay_sameEvidenceCannotSettleTerminalTaskTwice
  test_refundAfterThirdPartyReclaimedOnEscrow      # intake refund after a keeper's reclaim
  test_cancelledAuthorizationCannotDrainPendingRefunds
)
INSPECTOR_TESTS='settled tasks|Base Sepolia blocks|fmt6|erc7930 matches|changed body|unpublished key'
INSPECTOR_COUNT=6   # settled tasks are not "expired"; 0.2 s blocks; exact amounts; ENSIP-25 key matches Go; signature tamper checks
AGENTS_TESTS='regressions'
AGENTS_COUNT=4      # pinned heist evidence; Hedera gas ceiling; exact-only default 402; price within the stock spend cap

fail=0
run() { printf '\n=== %s\n' "$1"; shift; if ! (eval "$@"); then echo "=== FAILED"; fail=1; fi; }

go_re="^($(IFS='|'; echo "${GO_TESTS[*]}"))\$"
run "Go (${#GO_TESTS[@]})" "cd indexer && out=\$(go test -count=1 -race -run '$go_re' -v . 2>&1); echo \"\$out\" | grep -E '^(--- |ok|FAIL)'; n=\$(echo \"\$out\" | grep -c '^--- PASS'); [ \"\$n\" -eq ${#GO_TESTS[@]} ] || { echo \"expected ${#GO_TESTS[@]} passing tests, got \$n\"; exit 1; }"

forge_re="^($(IFS='|'; echo "${FORGE_TESTS[*]}"))\\("   # forge matches the signature, test_x()
run "Foundry (${#FORGE_TESTS[@]})" "cd contracts && out=\$(forge test --match-test '$forge_re' 2>&1); echo \"\$out\" | grep -E '^\[(PASS|FAIL)'; n=\$(echo \"\$out\" | grep -c '^\[PASS'); [ \"\$n\" -eq ${#FORGE_TESTS[@]} ] || { echo \"expected ${#FORGE_TESTS[@]} passing tests, got \$n\"; exit 1; }"

bun_count() { # dir pattern count
  printf "cd %s && out=\$(bun test -t '%s' 2>&1); echo \"\$out\" | tail -5; echo \"\$out\" | grep -qE '^ *%d pass' && echo \"\$out\" | grep -qE '^ *0 fail' || { echo 'expected %d passing tests'; exit 1; }" "$1" "$2" "$3" "$3"
}
run "Inspector ($INSPECTOR_COUNT)" "$(bun_count inspector "$INSPECTOR_TESTS" $INSPECTOR_COUNT)"
run "Agents ($AGENTS_COUNT)" "$(bun_count agents "$AGENTS_TESTS" $AGENTS_COUNT)"
run "C policy hash (golden, limits, sanitizers)" "cd native && make -s test"

echo
[ $fail -eq 0 ] && echo "all regression tests pass" || { echo "REGRESSION"; exit 1; }
