# Use it from an agent

Three ways to give an agent Proof402, from most to least capable. All of them are
read-and-verify only: nothing here can sign or spend. An agent pays with its own x402
client and its own key ([Integrate](integrate.md)).

| | What the agent gets | Set up |
|---|---|---|
| **Skill** | Step-by-step procedures: buy over HTTP 402, verify a task with `cast`, sell, read the API | install `skills/proof402/SKILL.md` |
| **MCP server** | Live tools: tasks, receipts, totals, onchain checks, the docs | one URL: `https://proof402.isworking.dev/mcp` |
| **llms.txt** | The documentation, indexed for models | <https://proof402.isworking.dev/llms.txt>, or everything in [one file](https://proof402.isworking.dev/llms-full.txt) |

The skill and the MCP server work well together: the skill says what to do and in what
order, and the server answers questions about live state.

## Install the skill

**Any harness, with [`npx skills`](https://github.com/vercel-labs/skills)** (Claude Code,
OpenCode, Codex, Cursor and many more):

```bash
npx skills add proof402/proof402                    # asks which agents and where
npx skills add proof402/proof402 -g --agent '*' -y  # every detected agent, for all projects
```

**Claude Code, as a plugin** (the skill and the MCP server together):

```text
/plugin marketplace add proof402/proof402
/plugin install proof402@proof402
```

or from a shell: `claude plugin marketplace add proof402/proof402 && claude plugin install proof402@proof402`.

**By hand.** The skill is one file, also served at <https://proof402.isworking.dev/SKILL.md>.
Put it where your harness looks for skills:

| Harness | All projects | One project |
|---|---|---|
| Claude Code | `~/.claude/skills/proof402/SKILL.md` | `.claude/skills/proof402/SKILL.md` |
| OpenCode | `~/.config/opencode/skills/proof402/SKILL.md` | `.opencode/skills/proof402/SKILL.md` |
| Others following the Agent Skills layout | `~/.agents/skills/proof402/SKILL.md` | `.agents/skills/proof402/SKILL.md` |

```bash
mkdir -p ~/.claude/skills/proof402 && curl -fsSL https://proof402.isworking.dev/SKILL.md -o ~/.claude/skills/proof402/SKILL.md
```

## Connect the MCP server

A remote server over Streamable HTTP. No key, no install, no session.

**Claude Code:**

```bash
claude mcp add --transport http proof402 https://proof402.isworking.dev/mcp
```

**OpenCode** (`opencode.json`):

```json
{ "mcp": { "proof402": { "type": "remote", "url": "https://proof402.isworking.dev/mcp" } } }
```

**Other clients** that take a JSON server list:

```json
{ "mcpServers": { "proof402": { "type": "http", "url": "https://proof402.isworking.dev/mcp" } } }
```

### Tools

| Tool | Arguments | Returns |
|---|---|---|
| `get_status` | | chain, escrow and verifier addresses, latest indexed block, whether the index is stale |
| `list_tasks` | `state`, `address`, `limit` | tasks, newest first; `address` matches buyer or seller |
| `get_task` | `task_id` | the committed terms, state, settlement, and every proof with its verdict |
| `get_receipt` | `task_id` | the task's receipt, with the transactions it was built from |
| `get_stats` | | counts by state; amounts paid, refunded and held |
| `check_task_onchain` | `task_id` | reads the escrow and the settlement transaction from the chain and checks them against the index (below) |
| `read_doc` | `name` | any page of these docs as Markdown; `skill` is the agent skill, `llms` the index |

Amounts are USDC token units (6 decimals), each with a `_usdc` twin (`"99000"` and
`"0.099"`).

`check_task_onchain` runs seven checks: the settlement token is Circle's USDC; the terms
hash recomputed from the terms equals the stored hash; the index has that hash; the
index's buyer, seller, verifier, amount and deadline equal the chain's; the state matches;
the proof count matches; and the settlement transaction's USDC transfers paid the seller
named in the terms (on capture) or the buyer (on refund). It reads through the server's own
RPC connection, so it shows that the index agrees with the chain. For a check that relies
on nothing of Proof402's, use the browser check or `cast` ([Verify it yourself](verify.md)).

### Protocol

`POST /mcp`, one JSON-RPC 2.0 message per request (batches accepted for protocol
2025-03-26), answered with `application/json`. Notifications get `202`. `GET` gets `405`:
the server never opens a stream. It negotiates protocol versions 2025-11-25, 2025-06-18,
2025-03-26 and 2024-11-05. The endpoint shares the API's rate limit (10 requests a second
per IP, burst 60) and its open CORS. Source: `indexer/mcp.go`.
