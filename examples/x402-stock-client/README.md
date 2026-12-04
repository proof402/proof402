# Pay Proof402 with a stock x402 client

`pay.mjs` is plain [`x402-fetch`](https://www.npmjs.com/package/x402-fetch) at its default
settings. Nothing in it knows about Proof402.

```sh
npm install
echo 0x<your Base Sepolia test key> > payer.key   # needs ≥ 0.10 testnet USDC, no ETH
node pay.mjs https://proof402.isworking.dev/x402/audit payer.key
```

What happens on chain:

1. The 402 offers scheme `exact` with `payTo` = `Proof402X402Intake`
   ([`0x9391…300c`](https://sepolia.basescan.org/address/0x9391c66cecb194fbf002a74b2fa03b298467300c)).
2. The client signs its usual EIP-3009 `TransferWithAuthorization` to that address.
3. The seller submits it to the intake, which opens a Proof402 escrow hold
   (seller, verifier, and a 10-minute window fixed in the contract).
4. The seller proves the work; the escrow pays it only if the verifier accepts.
   The `X-PAYMENT-RESPONSE` transaction is that capture.
5. No verified proof means no capture: after 10 minutes anyone can call
   `intake.refund(taskId)`, and the full amount goes back to the payer.
