// Offline self-test for the pure strategy functions in bot.mjs and the
// nonce derivation in bind.mjs. No network, no credentials: run with
// `node node/selftest.mjs` and expect every check to pass.

import {
  contractQty,
  dailyBrakeTripped,
  exitDecision,
  isNyseOpen,
  optionTypeFor,
  orderTag,
  pickContract,
  premiumBudget,
  quoteFresh,
  spreadFrac,
  spreadOk,
  trendSignal,
} from "./bot.mjs";
import { base32Encode, bindNonce, bindOrder } from "./bind.mjs";

let passed = 0;
let failed = 0;
function check(name, condition) {
  if (condition) {
    passed += 1;
    console.log("ok   " + name);
  } else {
    failed += 1;
    console.log("FAIL " + name);
  }
}
function near(a, b, eps = 1e-9) {
  return Math.abs(a - b) <= eps;
}

// Spread gate: 4% of mid is the line; crossed/empty books fail closed.
check("spreadFrac tight book", near(spreadFrac(0.99, 1.01), 0.02));
check("spreadOk at exactly 4%", spreadOk(0.98, 1.02));
check("spreadOk rejects 6%", !spreadOk(0.97, 1.03));
check("spreadOk rejects crossed book", !spreadOk(1.02, 0.98));
check("spreadOk rejects zero bid", !spreadOk(0, 1.0));

// Quote freshness.
check("fresh quote accepted", quoteFresh(100000, 110000));
check("stale quote rejected", !quoteFresh(100000, 120001));
check("missing timestamp rejected", !quoteFresh(NaN, 100000));

// Sizing: 1.5% of equity, hard caps respected, minimum qty enforced.
check("premiumBudget is 1.5% of equity", near(premiumBudget(10000), 150));
check("premiumBudget zero equity", premiumBudget(0) === 0);
check("US qty: $150 budget, $1.20 premium x100 -> 1", contractQty(10000, 1.2, 100) === 1);
check("US qty too expensive -> 0", contractQty(10000, 2.0, 100) === 0);
check("BTC qty rounds to 0.01 steps", near(contractQty(10000, 300, 1, 0.01), 0.5));
check("BTC qty below minimum -> 0", contractQty(1000, 2000, 1, 0.01) === 0);

// Attribution tags.
check("orderTag format", orderTag("abcd1234", 7) === "mf1.abcd1234.7");

// Trend signal with hysteresis.
const uptrend = Array.from({ length: 40 }, (_, i) => 100 + i * 0.5);
const downtrend = Array.from({ length: 40 }, (_, i) => 120 - i * 0.5);
const flat = Array.from({ length: 40 }, () => 100);
check("uptrend -> long", trendSignal(uptrend, 0) === 1);
check("downtrend -> short", trendSignal(downtrend, 0) === -1);
check("flat keeps previous direction (hysteresis)", trendSignal(flat, 1) === 1);
check("flat with no history stays neutral", trendSignal(flat, 0) === 0);
check("short history keeps previous", trendSignal([1, 2, 3], -1) === -1);
check("direction maps to option type", optionTypeFor(1) === "call" && optionTypeFor(-1) === "put" && optionTypeFor(0) === null);

// Exits.
check("take-profit at +35%", exitDecision(1.0, 1.35, 5) === "take-profit");
check("stop-loss at -25%", exitDecision(1.0, 0.75, 5) === "stop-loss");
check("hold inside the band", exitDecision(1.0, 1.1, 5) === null);
check("time-stop beats profit", exitDecision(1.0, 1.5, 1) === "time-stop");

// Daily brake.
check("brake trips at -3%", dailyBrakeTripped(-300, 10000));
check("brake clear at -2.9%", !dailyBrakeTripped(-290, 10000));
check("brake trips on unknown equity", dailyBrakeTripped(0, 0));

// NYSE session: 2026-12-29 is a Tuesday; 15:00 UTC = 10:00 ET (open),
// 22:00 UTC = 17:00 ET (closed); 2027-01-02 is a Saturday (closed).
check("NYSE open Tue 10:00 ET", isNyseOpen(new Date("2026-12-29T15:00:00Z")));
check("NYSE closed Tue 17:00 ET", !isNyseOpen(new Date("2026-12-29T22:00:00Z")));
check("NYSE closed Saturday", !isNyseOpen(new Date("2027-01-02T15:00:00Z")));

// Contract picking: options only, >= 3 days out, nearest expiry,
// strike nearest spot.
const now = Date.UTC(2026, 11, 29);
const day = 86400000;
const instruments = [
  { symbol: "SPY-C-600-near", asset_class: "option", underlying: "SPY", option_type: "call", strike: 600, expiry_ms: now + 2 * day },
  { symbol: "SPY-C-605", asset_class: "option", underlying: "SPY", option_type: "call", strike: 605, expiry_ms: now + 4 * day },
  { symbol: "SPY-C-595", asset_class: "option", underlying: "SPY", option_type: "call", strike: 595, expiry_ms: now + 4 * day },
  { symbol: "SPY-P-600", asset_class: "option", underlying: "SPY", option_type: "put", strike: 600, expiry_ms: now + 4 * day },
  { symbol: "SPY-stock", asset_class: "stock", underlying: "SPY", option_type: "call", strike: 600, expiry_ms: now + 4 * day },
];
const picked = pickContract(instruments, "SPY", "call", 601, now);
check("pickContract nearest expiry >=3d, ATM strike", picked && picked.symbol === "SPY-C-605");
check("pickContract none qualifies", pickContract(instruments, "QQQ", "call", 500, now) === null);

// Bind nonce: format, determinism, sensitivity to both ids.
const nonce = bindNonce("acct-1", "agent-1");
check("nonce prefix and length", nonce.startsWith("mf1:") && nonce.length === 44);
check("nonce charset base32", /^[A-Z2-7]+$/.test(nonce.slice(4)));
check("nonce deterministic", bindNonce("acct-1", "agent-1") === nonce);
check("nonce changes with agent", bindNonce("acct-1", "agent-2") !== nonce);
check("nonce changes with account", bindNonce("acct-2", "agent-1") !== nonce);
check("base32 of empty input", base32Encode(Buffer.alloc(0)) === "");
const order = bindOrder("acct-1", "agent-1");
check(
  "bind order shape",
  order.symbol === "BTC-USD" && order.side === "buy" && order.type === "limit" &&
    order.qty === 0.0001 && order.limit_price === 1 && order.time_in_force === "gtc" &&
    order.client_order_id === nonce
);

console.log(passed + " passed, " + failed + " failed");
process.exit(failed === 0 ? 0 : 1);
