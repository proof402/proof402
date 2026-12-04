/**
 * proof402-verify: check a Proof402 task against Base Sepolia without trusting Proof402.
 *
 * The chain checks are the site's own "Check against the chain" code (inspector/src/verify.ts),
 * bundled here unchanged, so the command line and the browser cannot drift apart.
 */
export { verifyTask, VERIFY_CHECKS, RPCS, DEPLOYMENTS_URL } from "../../inspector/src/verify";
export type { Check, CheckStatus, VerifyOptions } from "../../inspector/src/verify";
export { verifyAnswer, parseSignature, signedMessage, SIGN_DOMAIN } from "../../inspector/src/signature";
export type { KeysDoc, SigResult } from "../../inspector/src/signature";
export type { Task, Attempt } from "../../inspector/src/types";
export { fetchSigned, fetchTask, DEFAULT_API } from "./api";
export type { SignedAnswer, FetchedTask } from "./api";
