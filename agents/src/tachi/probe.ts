/** Throwaway probe: is the vault funding outpoint still unspent, and does the
 * daemon expose the refund co-sign route? */
import { tachiClient, SIGNET_RPC } from "./common";

const FUNDING_TXID = "20761ffb88de906b952d874075b1961708dd543ac388b4c394f329e98d6ae8fb";

const client = tachiClient();

async function main() {
  const tx = await client.bitcoinRPC<{
    confirmations?: number;
    vout: Array<{ n: number; value: number; scriptPubKey: { hex: string; address?: string } }>;
  }>({ method: "getrawtransaction", params: [FUNDING_TXID, true] });
  console.log("funding tx:", JSON.stringify(tx.result, null, 2));

  try {
    const out = await client.bitcoinRPC({
      method: "gettxout",
      params: [FUNDING_TXID, 0, true],
    });
    console.log("gettxout:", JSON.stringify(out.result, null, 2));
  } catch (e) {
    console.log("gettxout failed:", (e as Error).message);
  }

  for (const path of ["/tachi_signTransaction", "/tachi_signTransfer"]) {
    const r = await fetch(`${SIGNET_RPC}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    }).catch((e) => ({ status: 0, statusText: (e as Error).message }) as Response);
    console.log(`${path} -> ${r.status} ${r.statusText}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
