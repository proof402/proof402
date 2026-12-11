# Proof402 public demo: the evidence indexer (Go) serving its REST API, the
# guarded heist endpoint, and the built inspector (React) from one origin.

FROM oven/bun:1@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS inspector
WORKDIR /src/inspector
COPY inspector/package.json inspector/bun.lock ./
RUN bun install --frozen-lockfile
COPY inspector/ ./
# The docs pages and agent files are built from the repository's own Markdown.
COPY README.md PLAN.md /src/
COPY docs/ /src/docs/
COPY skills/ /src/skills/
RUN bunx --bun vite build && bun scripts/prerender-docs.tsx

FROM golang:1.27-alpine@sha256:70bd7ddea8b6cbe5d6943cde279d6b67feb10cc924fb9100d1d8757c1575b280 AS indexer
WORKDIR /src/indexer
COPY indexer/go.mod indexer/go.sum ./
RUN go mod download
COPY indexer/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/proof402-indexer .

FROM alpine:3.25@sha256:69447917796609cfd4bc55d0e4989e311549510ca3c5ee4eb768e25dce5f78bc
RUN apk add --no-cache ca-certificates && adduser -D -u 10001 app && mkdir -p /data && chown app /data
WORKDIR /app
COPY --from=indexer /out/proof402-indexer /app/proof402-indexer
COPY --from=inspector /src/inspector/dist /app/dist
COPY simulator/out/latest.json /app/sim/latest.json
COPY deploy/seed/indexer.db /app/seed/indexer.db
COPY deploy/entrypoint.sh /app/entrypoint.sh
USER app
EXPOSE 8080
# Base Sepolia deployment (deployments/basesepolia.json). The heist key comes
# from the PROOF402_INDEXER_ATTACKER_KEY secret; without it the endpoint is off.
ENTRYPOINT ["/app/entrypoint.sh", \
  "-rpc", "https://sepolia.base.org", \
  "-escrow", "0x74508e9021ab55a4c657a34eb34b83ca29295d24", \
  "-previous-escrow", "0xa089f3b41838cb88e9389e4a76ff838d5e1138cf@67018284", \
  "-verifier", "0x984cf504165c1be7c734a4bec527736bf0102084", \
  "-chain", "84532", "-from", "67518671", \
  "-db", "/data/indexer.db", "-listen", "0.0.0.0:8080", \
  "-explorer", "https://sepolia.basescan.org", "-chunk", "200", "-poll", "4s", \
  "-static", "/app/dist", "-sim", "/app/sim", "-guard", \
  "-heist-daily-cap", "200", "-heist-gas-floor-eth", "0.0001", \
  "-x402-upstream", "http://proof402-loop.internal:8402", \
  "-agent-registry", "0x8063564c4d1d4a69a246db493e0f43473bb4a96a"]
