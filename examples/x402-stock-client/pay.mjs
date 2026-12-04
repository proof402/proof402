// Off-the-shelf x402 client (Coinbase x402-fetch, default config). Nothing Proof402-specific.
import { wrapFetchWithPayment, decodeXPaymentResponse } from "x402-fetch";
import { createWalletClient, http, publicActions } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { readFileSync } from "node:fs";
const account = privateKeyToAccount(readFileSync(process.argv[3], "utf8").trim());
const wallet = createWalletClient({ account, chain: baseSepolia, transport: http("https://sepolia.base.org") }).extend(publicActions);
const t0 = Date.now();
const res = await wrapFetchWithPayment(fetch, wallet)(process.argv[2]);
const body = await res.json();
const pr = res.headers.get("x-payment-response");
console.log(JSON.stringify({ status: res.status, ms: Date.now() - t0, payer: account.address, paymentResponse: pr ? decodeXPaymentResponse(pr) : null, finding: body.finding?.title, settlement: body.settlement, error: body.error }, null, 2));
