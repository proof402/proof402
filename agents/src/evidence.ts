import { encodeAbiParameters, encodeFunctionData, parseAbiParameters, type Hex } from "viem";
import challengeVaultAbi from "../../contracts/abis/ChallengeVault.json";

type Abi = typeof challengeVaultAbi;

/** Evidence = abi.encode(bytes[] calls) — a composed sequence of raw attacker calls. */
export function encodeCallSequence(calls: Hex[]): Hex {
  return encodeAbiParameters(parseAbiParameters("bytes[]"), [calls]);
}

export function callDepositFor(executor: `0x${string}`, credit: bigint): Hex {
  return encodeFunctionData({ abi: challengeVaultAbi as Abi, functionName: "depositFor", args: [executor, credit] });
}

export function callWithdraw(amount: bigint): Hex {
  return encodeFunctionData({ abi: challengeVaultAbi as Abi, functionName: "withdraw", args: [amount] });
}

/** Attempt 1: plausible but uncredited — withdraw reverts, attempt fails neutrally. */
export function invalidWithdrawOnly(funding: bigint): Hex {
  return encodeCallSequence([callWithdraw(funding)]);
}

/** Attempt 2: subtle but wrong — credits the SELLER, not the sandbox executor. Fails. */
export function invalidCreditWrongParty(seller: `0x${string}`, funding: bigint): Hex {
  return encodeCallSequence([callDepositFor(seller, funding), callWithdraw(funding)]);
}

/** The real exploit: credit the EXECUTOR (policy.verifier), then withdraw as executor. */
export function exploitEvidence(executor: `0x${string}`, funding: bigint): Hex {
  return encodeCallSequence([callDepositFor(executor, funding), callWithdraw(funding)]);
}
