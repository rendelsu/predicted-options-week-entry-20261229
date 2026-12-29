// Bind helper for predicted-options-all-week-01.
//
// The bounty links this repository entry to the predicted.gg agent that
// trades by means of a resting limit order whose client_order_id is a
// nonce derived from the make.fun account id and the agent id. The
// order itself (buy 0.0001 BTC-USD at a limit of 1, good-til-cancelled)
// is designed never to fill; it exists purely as an on-venue receipt.
//
// Dry-run is the default: without LIVE=1 this prints the order it would
// place and makes zero network calls.

import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const COMPETITION = "predicted-options-all-week-01";
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

// RFC 4648 base32, uppercase, no padding.
export function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

// "mf1:" followed by the first 40 base32 characters of the SHA-256 of
// the bind string binding competition, make.fun account, and agent.
export function bindNonce(makefunAccountId, agentId) {
  const material =
    "makefun predicted bind v1\n" + COMPETITION + "\n" +
    makefunAccountId + "\n" + agentId;
  const digest = createHash("sha256").update(material, "utf8").digest();
  return "mf1:" + base32Encode(digest).slice(0, 40);
}

export function bindOrder(makefunAccountId, agentId) {
  return {
    symbol: "BTC-USD",
    side: "buy",
    type: "limit",
    qty: 0.0001,
    limit_price: 1,
    time_in_force: "gtc",
    client_order_id: bindNonce(makefunAccountId, agentId),
  };
}

async function runLive(order) {
  const apiBase = process.env.PREDICTED_API_BASE || "https://api.predicted.gg";
  if (!process.env.PREDICTED_API_KEY) {
    throw new Error("PREDICTED_API_KEY is required when LIVE=1");
  }
  const res = await fetch(apiBase + "/v1/orders", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + process.env.PREDICTED_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(order),
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text };
  }
  if (!res.ok) throw new Error("API " + res.status + ": " + text.slice(0, 200));

  const receipt = {
    handle: process.env.HANDLE || body.handle || null,
    order,
    receipt: body,
  };
  const outPath = process.env.PREDICTED_JSON_PATH || "PREDICTED.json";
  writeFileSync(outPath, JSON.stringify(receipt, null, 2) + "\n");
  console.log("bind order placed; wrote " + outPath);
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const makefunAccountId = process.env.MAKEFUN_ACCOUNT_ID;
  const agentId = process.env.AGENT_ID;
  if (!makefunAccountId || !agentId) {
    console.error("MAKEFUN_ACCOUNT_ID and AGENT_ID are required");
    process.exit(1);
  }
  const order = bindOrder(makefunAccountId, agentId);
  if (process.env.LIVE === "1") {
    runLive(order).catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
  } else {
    console.log("DRY RUN (set LIVE=1 to place). No network calls made.");
    console.log(JSON.stringify(order, null, 2));
  }
}
