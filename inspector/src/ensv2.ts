/**
 * Name an agent with your own ENSv2 name — without handing over the name.
 *
 * The owner of `parent.eth` (ENSv2, Ethereum mainnet) creates `<label>.parent.eth` for an
 * agent. Every transaction is signed by the owner in their own wallet; Proof402 never
 * holds a key to the name. The agent gets a resolver of its own, so the edit rights it is
 * delegated can never reach the owner's other names (an Enhanced Access Control role on
 * a resolver covers every name that resolver serves).
 *
 *   1. subregistry   deploy a UserRegistry for parent.eth          (only if it has none)
 *   2. attach        ETHRegistry.setSubregistry(parent)            (only if it has none)
 *   3. resolver      deploy a PermissionedResolver for the agent name only, with its
 *                    records written in the same transaction (initialize skips role checks)
 *   4. register      UserRegistry.register(label, owner, –, resolver, …)   or setResolver
 *   5. delegate      grantSetterRoles: the agent's wallet may edit ONLY the listed text
 *                    keys (e.g. agent-endpoint[web]) — not addr, not other keys, not other names
 *
 * Contracts and semantics: verified ENSv2 mainnet sources (UserRegistry 0xfaa2…, deployed by
 * ENS's deployer 0x85a7…; PermissionedResolverImpl 0x565b…; VerifiableFactory 0x7751…).
 * Rehearsed end-to-end on a mainnet fork: agents/src/ensv2-rehearse.ts.
 */
import { encodeFunctionData, keccak256, namehash, parseAbi, toBytes, toHex, type Address, type Hex, type PublicClient } from "viem";
import { normalize, packetToBytes } from "viem/ens";

export const ENSV2 = {
  chainId: 1,
  ethRegistry: "0xf60aba43e1f7f3dab1186ff03b561401c9df85e2",
  factory: "0x77510ba162dfea3d8989e3f0928a691b345730d2",
  userRegistryImpl: "0xfaa23592aca10a6d8875b18ea86954e8eb6d8d72",
  resolverImpl: "0x565b0f456a04ac9b48758190e90030623cff57c5",
} as const satisfies Record<string, string | number>;

// ---- roles (RegistryRolesLib / PermissionedResolverLib) -------------------------------
const admin = (r: bigint) => r << 128n;
const withAdmin = (...rs: bigint[]) => rs.reduce((a, r) => a | r | admin(r), 0n);
const REG = {
  REGISTRAR: 1n << 0n,
  REGISTER_RESERVED: 1n << 4n,
  SET_PARENT: 1n << 8n,
  UNREGISTER: 1n << 12n,
  RENEW: 1n << 16n,
  SET_SUBREGISTRY: 1n << 20n,
  SET_RESOLVER: 1n << 24n,
  CAN_TRANSFER_ADMIN: (1n << 28n) << 128n,
  SET_URI: 1n << 36n,
  UPGRADE: 1n << 124n,
};
/** Owner of the new subregistry: every registry role, with admin. */
export const SUBREGISTRY_OWNER_ROLES =
  withAdmin(REG.REGISTRAR, REG.REGISTER_RESERVED, REG.SET_PARENT, REG.UNREGISTER, REG.RENEW, REG.SET_SUBREGISTRY, REG.SET_RESOLVER, REG.SET_URI, REG.UPGRADE) |
  REG.CAN_TRANSFER_ADMIN;
/** Token roles for the agent name (ENS's UNEMANCIPATED_ROLE_BITMAP + renew). */
export const AGENT_NAME_TOKEN_ROLES = withAdmin(REG.SET_SUBREGISTRY, REG.SET_RESOLVER, REG.UNREGISTER, REG.RENEW) | REG.CAN_TRANSFER_ADMIN;
export const ROLE_SET_TEXT = 1n << 4n;
const RES = { ADDRESS: 1n << 0n, TEXT: 1n << 4n, CONTENTHASH: 1n << 8n, ABI: 1n << 12n, INTERFACE: 1n << 16n, NAME: 1n << 20n, DATA: 1n << 24n, LINK: 1n << 28n, UPGRADE: 1n << 124n };
/** Owner of the agent's resolver: every resolver role, with admin (so the owner can grant and revoke). */
export const RESOLVER_OWNER_ROLES = withAdmin(...Object.values(RES));

// ---- ABIs (signatures from the verified sources) ---------------------------------------
export const registryAbi = parseAbi([
  "function getOwner(uint256 anyId) view returns (address)",
  "function getSubregistry(string label) view returns (address)",
  "function getResolver(string label) view returns (address)",
  "function getExpiry(uint256 anyId) view returns (uint64)",
  "function setSubregistry(uint256 anyId, address registry)",
  "function setResolver(uint256 anyId, address resolver)",
  "function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256)",
  "function initialize((address account, uint256 roleBitmap)[] grants)",
]);
export const resolverAbi = parseAbi([
  "function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)",
  "function setAddress(bytes name, uint256 coinType, bytes addressBytes)",
  "function setText(bytes name, string key, string value)",
  "function setData(bytes name, string key, bytes value)",
  "function grantSetterRoles(bytes setter, address account) returns (bool)",
  "function revokeRoles(uint256 resource, uint256 roleBitmap, address account) returns (bool)",
  "function multicall(bytes[] calls) returns (bytes[])",
  "function roles(uint256 resource, address account) view returns (uint256)",
  "function hasRoles(uint256 resource, uint256 roleBitmap, address account) view returns (bool)",
]);
export const factoryAbi = parseAbi([
  "function deployProxy(address implementation, uint256 salt, bytes data) returns (address)",
  "function predictProxyAddress(address deployer, uint256 salt) view returns (address)",
]);

// ---- helpers ----------------------------------------------------------------------------
export const dnsName = (name: string): Hex => toHex(packetToBytes(name));
export const labelId = (label: string) => BigInt(keccak256(toBytes(label)));
/** Resource id the resolver uses for a text key (PermissionedResolverLib.resource). */
export const textResource = (key: string) => BigInt(keccak256(toBytes(key)));
const ZERO = "0x0000000000000000000000000000000000000000";

export function splitAgentName(input: string): { name: string; label: string; parentLabel: string; parent: string } {
  const name = normalize(input.trim());
  const parts = name.split(".");
  if (parts.length !== 3 || parts[2] !== "eth")
    throw new Error("use a name of the form <agent>.<yourname>.eth (one level under an ENSv2 .eth name)");
  return { name, label: parts[0], parentLabel: parts[1], parent: `${parts[1]}.eth` };
}

export type AgentNameState = {
  name: string;
  label: string;
  parentLabel: string;
  parent: string;
  parentOwner: Address | null;
  parentExpiry: bigint;
  subregistry: Address | null;
  labelOwner: Address | null;
  labelResolver: Address | null;
};

export async function readAgentNameState(client: PublicClient, input: string): Promise<AgentNameState> {
  const n = splitAgentName(input);
  const eth = { address: ENSV2.ethRegistry as Address, abi: registryAbi } as const;
  const [parentOwner, parentExpiry, sub] = await Promise.all([
    client.readContract({ ...eth, functionName: "getOwner", args: [labelId(n.parentLabel)] }),
    client.readContract({ ...eth, functionName: "getExpiry", args: [labelId(n.parentLabel)] }),
    client.readContract({ ...eth, functionName: "getSubregistry", args: [n.parentLabel] }),
  ]);
  const subregistry = sub === ZERO ? null : sub;
  let labelOwner: Address | null = null;
  let labelResolver: Address | null = null;
  if (subregistry) {
    const r = { address: subregistry, abi: registryAbi } as const;
    const [o, res] = await Promise.all([
      client.readContract({ ...r, functionName: "getOwner", args: [labelId(n.label)] }).catch(() => ZERO),
      client.readContract({ ...r, functionName: "getResolver", args: [n.label] }).catch(() => ZERO),
    ]);
    labelOwner = o === ZERO ? null : (o as Address);
    labelResolver = res === ZERO ? null : (res as Address);
  }
  return { ...n, parentOwner: parentOwner === ZERO ? null : parentOwner, parentExpiry, subregistry, labelOwner, labelResolver };
}

export type AgentSpec = {
  wallet: Address; // the agent's registry wallet: addr record + the delegate
  registry: { chainId: number; address: string; agentId: number }; // its ERC-8004 entry (ENSIP-25)
  texts: Record<string, string>; // agent-context, agent-endpoint[web], description, …
  data?: Record<string, Hex>; // ENSIP-24 data records: ENSIP-28 owned accounts + consents, ENSIP-31 payment-preference (record pack)
  delegateKeys: string[]; // text keys the agent may edit itself
};

/** `done`: already true onchain (a resumed run skips it). */
export type Step = { id: string; title: string; detail: string; to: Address; data: Hex; produces?: Address; done?: boolean };

/** ERC-7930 interoperable address (EVM form) — the registry key ENSIP-25 uses. */
export function erc7930(chainId: number, address: string): string {
  let ref = chainId.toString(16);
  if (ref.length % 2) ref = "0" + ref;
  return `0x00010000${(ref.length / 2).toString(16).padStart(2, "0")}${ref}14${address.slice(2).toLowerCase()}`;
}

/** The transactions, in order, for `owner` to name `agent` with `state.name`. Reads predicted addresses. */
export async function planAgentName(client: PublicClient, state: AgentNameState, owner: Address, agent: AgentSpec): Promise<Step[]> {
  if (!state.parentOwner) throw new Error(`${state.parent} is not an active ENSv2 name`);
  if (state.parentOwner.toLowerCase() !== owner.toLowerCase())
    throw new Error(`${state.parent} is owned by ${state.parentOwner}, not the connected wallet ${owner}`);
  if (state.labelOwner && state.labelOwner.toLowerCase() !== owner.toLowerCase())
    throw new Error(`${state.name} already exists and is owned by ${state.labelOwner}`);

  const dns = dnsName(state.name);
  const node = namehash(state.name);
  const f = { address: ENSV2.factory as Address, abi: factoryAbi } as const;
  const regSalt = BigInt(keccak256(toBytes(`proof402.subregistry:${namehash(state.parent)}`)));
  const resSalt = BigInt(keccak256(toBytes(`proof402.agent-resolver:${node}`)));
  const steps: Step[] = [];

  const deployed = async (a: Address) => ((await client.getCode({ address: a })) ?? "0x") !== "0x";
  let subregistry = state.subregistry;
  if (!subregistry) {
    subregistry = await client.readContract({ ...f, functionName: "predictProxyAddress", args: [owner, regSalt] });
    steps.push({
      done: await deployed(subregistry),
      id: "subregistry",
      title: `Create a subname registry for ${state.parent}`,
      detail: `UserRegistry (ENS implementation ${ENSV2.userRegistryImpl.slice(0, 8)}…) owned by you.`,
      to: f.address,
      data: encodeFunctionData({
        abi: factoryAbi,
        functionName: "deployProxy",
        args: [ENSV2.userRegistryImpl, regSalt, encodeFunctionData({ abi: registryAbi, functionName: "initialize", args: [[{ account: owner, roleBitmap: SUBREGISTRY_OWNER_ROLES }]] })],
      }),
      produces: subregistry,
    });
    steps.push({
      id: "attach",
      title: `Attach it to ${state.parent}`,
      detail: "ETHRegistry.setSubregistry — subnames of your name now live in your registry.",
      to: ENSV2.ethRegistry,
      data: encodeFunctionData({ abi: registryAbi, functionName: "setSubregistry", args: [labelId(state.parentLabel), subregistry] }),
    });
  }

  const resolver = await client.readContract({ ...f, functionName: "predictProxyAddress", args: [owner, resSalt] });
  const ensip25 = `agent-registration[${erc7930(agent.registry.chainId, agent.registry.address)}][${agent.registry.agentId}]`;
  const calls: Hex[] = [
    encodeFunctionData({ abi: resolverAbi, functionName: "setAddress", args: [dns, 60n, agent.wallet] }),
    ...Object.entries({ ...agent.texts, [ensip25]: "1" }).map(([k, v]) => encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [dns, k, v] })),
    ...Object.entries(agent.data ?? {}).map(([k, v]) => encodeFunctionData({ abi: resolverAbi, functionName: "setData", args: [dns, k, v] })),
  ];
  const consents = Object.keys(agent.data ?? {}).filter((k) => /^accounts\[\d+\]\[/.test(k)).length;
  steps.push({
    done: await deployed(resolver),
    id: "resolver",
    title: `Deploy a resolver for ${state.name} only, with its records`,
    detail: `PermissionedResolver owned by you; sets addr → ${agent.wallet}, ENSIP-25 for agent #${agent.registry.agentId}, and ${Object.keys(agent.texts).length} text records${consents ? `, ${consents} signed owned-account consents (ENSIP-28) and payment preference (ENSIP-31)` : ""}.`,
    to: f.address,
    data: encodeFunctionData({
      abi: factoryAbi,
      functionName: "deployProxy",
      args: [ENSV2.resolverImpl, resSalt, encodeFunctionData({ abi: resolverAbi, functionName: "initialize", args: [[{ account: owner, roleBitmap: RESOLVER_OWNER_ROLES }], calls] })],
    }),
    produces: resolver,
  });

  steps.push(
    state.labelOwner
      ? {
          done: state.labelResolver?.toLowerCase() === resolver.toLowerCase(),
          id: "point",
          title: `Point ${state.name} at its resolver`,
          detail: "setResolver on your subname registry.",
          to: subregistry,
          data: encodeFunctionData({ abi: registryAbi, functionName: "setResolver", args: [labelId(state.label), resolver] }),
        }
      : {
          id: "register",
          title: `Create ${state.name}`,
          detail: `Registered to you in your subname registry, expiring with ${state.parent}.`,
          to: subregistry,
          data: encodeFunctionData({
            abi: registryAbi,
            functionName: "register",
            args: [state.label, owner, ZERO, resolver, AGENT_NAME_TOKEN_ROLES, state.parentExpiry],
          }),
        },
  );

  const granted =
    (await deployed(resolver)) &&
    (
      await Promise.all(
        agent.delegateKeys.map((k) =>
          client.readContract({ address: resolver, abi: resolverAbi, functionName: "hasRoles", args: [textResource(k), ROLE_SET_TEXT, agent.wallet] }).catch(() => false),
        ),
      )
    ).every(Boolean);
  steps.push({
    done: granted,
    id: "delegate",
    title: `Let the agent edit only ${agent.delegateKeys.join(", ")}`,
    detail: `Enhanced Access Control: ${agent.wallet} gets the text-setter role for these keys on this resolver only. It cannot change addr, other keys, or any other name; you can revoke it.`,
    to: resolver,
    data: encodeFunctionData({
      abi: resolverAbi,
      functionName: "multicall",
      args: [
        agent.delegateKeys.map((k) =>
          encodeFunctionData({
            abi: resolverAbi,
            functionName: "grantSetterRoles",
            args: [encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: ["0x", k, ""] }), agent.wallet],
          }),
        ),
      ],
    }),
  });
  return steps;
}

/** The owner takes a delegated key back. */
export function revokeStep(resolver: Address, key: string, agent: Address): Step {
  return {
    id: `revoke:${key}`,
    title: `Revoke the agent's right to edit ${key}`,
    detail: "revokeRoles on the agent's resolver; effective immediately.",
    to: resolver,
    data: encodeFunctionData({ abi: resolverAbi, functionName: "revokeRoles", args: [textResource(key), ROLE_SET_TEXT, agent] }),
  };
}

export type FleetMember = { label: string; spec: AgentSpec };

/** Record pack (agents/src/ensv2-pack.ts), served at /ensv2/<parent>.json: texts + signed data records per label. */
export type RecordPack = { parent: string; chainId: number; names: Record<string, { texts: Record<string, string>; data: Record<string, Hex> }> };
export function applyPack(members: FleetMember[], pack: RecordPack | null): FleetMember[] {
  if (!pack) return members;
  return members.map((m) => {
    const p = pack.names[m.label];
    return p ? { ...m, spec: { ...m.spec, texts: { ...m.spec.texts, ...p.texts }, data: p.data } } : m;
  });
}
export type FleetStep = Step & { agent: string };

/**
 * Plan names for several agents under one parent: the subregistry is created once and the
 * later agents use its predicted address, so the whole fleet can go in one batch (EIP-5792).
 */
export async function planFleet(client: PublicClient, parent: string, owner: Address, members: FleetMember[]): Promise<FleetStep[]> {
  const out: FleetStep[] = [];
  let predictedSub: Address | null = null;
  for (const m of members) {
    let st = await readAgentNameState(client, `${m.label}.${parent}`);
    if (!st.subregistry && predictedSub) st = { ...st, subregistry: predictedSub };
    const steps = await planAgentName(client, st, owner, m.spec);
    const sub = steps.find((s) => s.id === "subregistry");
    if (sub?.produces) predictedSub = sub.produces;
    out.push(...steps.map((s) => ({ ...s, id: `${m.label}:${s.id}`, agent: m.label })));
  }
  return out;
}

/** Agent wallet's delegated text keys on its resolver, read live. */
export async function delegatedKeys(client: PublicClient, resolver: Address, agent: Address, keys: string[]) {
  return Promise.all(
    keys.map(async (k) => ({
      key: k,
      granted: await client
        .readContract({ address: resolver, abi: resolverAbi, functionName: "hasRoles", args: [textResource(k), ROLE_SET_TEXT, agent] })
        .catch(() => false),
    })),
  );
}
