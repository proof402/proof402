#!/usr/bin/env bash
# Runs every test suite in the repository. Exit status is non-zero if any suite fails.
#   scripts/test-all.sh            all suites whose tools are installed
#   scripts/test-all.sh go native  only the named suites
set -uo pipefail
cd "$(dirname "$0")/.."

declare -a names=(contracts indexer native inspector verify agents simulator policy lean)
declare -A cmd=(
  [contracts]="cd contracts && forge test"
  [indexer]="cd indexer && go vet ./... && go test -race -count=1 ./..."
  [native]="cd native && make test"
  [inspector]="cd inspector && bun test && bunx --bun tsc -b"
  [verify]="cd verify && bun test && bun run typecheck"
  [agents]="cd agents && bun test && bun run golden"
  [simulator]="cd simulator && cargo test --quiet"
  [policy]="cd policy && cabal test"
  [lean]="cd lean && lake build"
)
declare -A tool=([contracts]=forge [indexer]=go [native]=cc [inspector]=bun [verify]=bun [agents]=bun [simulator]=cargo [policy]=cabal [lean]=lake)

[[ $# -gt 0 ]] && names=("$@")
failed=() skipped=()
for n in "${names[@]}"; do
  [[ -n "${cmd[$n]:-}" ]] || { echo "unknown suite: $n" >&2; exit 2; }
  if ! command -v "${tool[$n]}" >/dev/null; then skipped+=("$n"); continue; fi
  printf '\n=== %s: %s\n' "$n" "${cmd[$n]}"
  start=$SECONDS
  if (eval "${cmd[$n]}"); then
    printf '=== %s: ok (%ds)\n' "$n" $((SECONDS - start))
  else
    printf '=== %s: FAILED\n' "$n"
    failed+=("$n")
  fi
done

echo
[[ ${#skipped[@]} -gt 0 ]] && echo "skipped (tool not installed): ${skipped[*]}"
if [[ ${#failed[@]} -gt 0 ]]; then
  echo "FAILED: ${failed[*]}"
  exit 1
fi
echo "all suites pass"
