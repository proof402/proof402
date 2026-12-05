# Operations

How the public deployment is built, configured and run. Two Fly.io apps in region `sin`.

## `proof402`: site, API, heist endpoint

| | |
|---|---|
| Config | [`fly.toml`](../fly.toml), image [`deploy/Dockerfile`](../deploy/Dockerfile) |
| Runs | the Go indexer with `-static` (the built inspector) and `-sim` (simulator output) |
| Port | 8080 behind Fly's proxy; health check `GET /health` every 30 s |
| Storage | volume `proof402_data` at `/data` (`indexer.db`). On first boot the entrypoint copies a bundled snapshot (`deploy/seed/indexer.db`) so ingestion resumes at its cursor instead of re-reading from the deployment block. The snapshot is gitignored: from a fresh clone, copy any earlier `indexer.db` there, or the image build stops at its `COPY` |
| Secrets | `PROOF402_INDEXER_ATTACKER_KEY`: the heist wallet, gas only; `PROOF402_SIGNING_SEED`: the answer-signing keys |
| Flags | Base Sepolia deployment, `-guard` with a daily cap of 200 and a 0.0001 ETH gas floor, `-x402-upstream http://proof402-loop.internal:8402` |

```bash
cd inspector && bun run build      # the image copies inspector/dist
flyctl deploy --app proof402 --remote-only
curl -s https://proof402.isworking.dev/health
```

Static files are compressed at start-up (about 3–4 s); `/health` answers immediately.

## `proof402-loop`: agents and x402 sellers

| | |
|---|---|
| Config | [`deploy/fly.loop.toml`](../deploy/fly.loop.toml), image [`deploy/loop.Dockerfile`](../deploy/loop.Dockerfile) |
| Runs | `bun run src/loop.ts`: one cycle every `PROOF402_LOOP_INTERVAL_S` (1200 s) |
| Network | no public port; the x402 sellers listen on `[::]:8402` on Fly's private network, which the public app proxies to. That network spans the Fly organization, so other apps in it can reach the sellers too ([security review, 19](security-review.md#19-the-seller-on-the-private-network)) |
| Secrets | `PROOF402_{BUYER,SPECIALIST_A,SPECIALIST_B}_{ADDRESS,PRIVATE_KEY}`, `PROOF402_TACHI_B_KEY` |

```bash
flyctl deploy --config deploy/fly.loop.toml --dockerfile deploy/loop.Dockerfile --remote-only
flyctl logs --app proof402-loop
```

The public machine holds no agent keys. Splitting the apps means a compromise of the
public-facing process can at most spend the heist wallet's gas.

## Keeping the loop funded

Each cycle spends 1.00 USDC per task (5.00 for the 24-hour heist target) plus gas. B sends
its earnings back to the buyer when the buyer falls below 20 USDC, so USDC mostly
circulates; the 1% fee and gas are the real costs. Each wallet skips its steps when its ETH
balance falls below a floor, and the cycle logs which wallet to top up. Faucets: Base
Sepolia ETH from any public faucet, USDC from <https://faucet.circle.com>.

## Replacing the escrow

The escrow and the x402 intake are immutable, so a fix to either means new contracts:

```bash
cd agents
PROOF402_NETWORK=basesepolia bun run src/escrow-upgrade.ts           # dry run: prints the plan
PROOF402_NETWORK=basesepolia bun run src/escrow-upgrade.ts deploy    # deploy, rewrite the manifest
```

The script deploys the escrow, numbering tasks from the next thousand above the old
escrow's, then an intake with the old intake's terms read from the chain. It moves the old
escrow to `previousEscrows` in `deployments/basesepolia.json` and prints the indexer flags.
Then:

1. Put those flags in `deploy/Dockerfile`, keeping one `-previous-escrow` per earlier escrow,
   so old tasks stay on the site.
2. Replace the addresses in the docs and the skill (`git grep` the old ones), then commit
   and push. The site's anchor check reads the manifest from `main`; GitHub caches it for up
   to five minutes.
3. Deploy both apps, then check `/health` (`previous_escrows`), a purchase, a heist and
   `npx proof402-verify` on a new task and an old one.

## Secrets

- Locally: a repo-root `.env` (gitignored with every `.env.*`); `agents/src/env.ts` lists
  each variable. Keys are never printed by any script.
- On Fly: `flyctl secrets set NAME=value --app <app>`. The value is never echoed back.
- The ENS owner key for `pay402.base.eth` is not on either app; the owner signs those
  transactions in their own wallet. The record-writer key can only edit the three agent
  names' records.

## When something looks wrong

| Symptom | Check |
|---|---|
| Site shows "polling" instead of "live" | the stream fell back after errors; `curl -N https://proof402.isworking.dev/v1/stream` should print an event at once |
| `/health` says `stale: true` | the indexer can't reach the RPC or is behind; `flyctl logs --app proof402` |
| No new tasks for > 20 min | loop logs; usually a wallet below its gas floor |
| Heist button shows a recorded run | the guard refused (cooldown, cap or gas floor); the response says which |
| A page breaks in the browser | look for `[csp]` lines in the app logs: the browser reports every blocked request |
