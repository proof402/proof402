# Proof402 agent loop: buyer + specialists A/B acting out the five facts on
# Base Sepolia every cycle. Runs as its own Fly app with no public port, so the
# internet-facing inspector machine never holds agent keys.
FROM oven/bun:1@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18
WORKDIR /app/agents
COPY agents/package.json agents/bun.lock ./
RUN bun install --frozen-lockfile --production
COPY agents/src ./src
COPY agents/tsconfig.json ./
COPY contracts/abis /app/contracts/abis
COPY contracts/bytecode /app/contracts/bytecode
COPY deployments /app/deployments
ENV PROOF402_NETWORK=basesepolia
USER bun
CMD ["bun", "run", "src/loop.ts"]
