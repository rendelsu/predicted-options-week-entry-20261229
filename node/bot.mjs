// Live options bot for predicted-options-all-week-01.
//
// Design summary (see README for the full rationale): long options
// only, so risk per trade is capped at the premium paid; a hard spread
// gate keeps the bot out of books where the fill penalty would eat the
// edge; small fixed-fractional premium budgets and a daily loss brake
// protect the risk-adjusted score; an EMA trend signal with a deadband
// picks call vs. put without whipsawing on noise.
//
// Dry-run is the default: without LIVE=1 this prints the plan and makes
// zero network calls. The pure strategy functions are exported so
// node/selftest.mjs can exercise them offline.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const CONFIG = {
  maxSpreadFrac: 0.04, // trade only when spread <= 4% of mid
  quoteMaxAgeMs: 15000, // quotes older than this are stale
  premiumFrac: 0.015, // premium budget per trade: 1.5% of equity
  premiumHardCapFrac: 0.05, // never budget more than 5% of equity
  orderCapFrac: 0.25, // a single order never exceeds 25% of equity
  maxConcurrent: 3,
  takeProfitFrac: 0.35, // close at +35% of premium paid
  stopLossFrac: -0.25, // close at -25% of premium paid
  minDaysToExpiry: 3, // do not open inside the final 3 days
  timeStopDays: 1, // close when <= 1 day remains
  dailyLossBrakeFrac: -0.03, // stop opening after -3% day
  emaFast: 8,
  emaSlow: 21,
  deadbandFrac: 0.0015, // hysteresis band around the EMA cross
  usUnderlyings: ["SPY", "QQQ", "AAPL"],
  cryptoUnderlyings: ["BTC_USDC", "ETH_USDC"],
  usMultiplier: 100,
  minQty: { BTC_USDC: 0.01, ETH_USDC: 0.1 },
};

// ---------- pure strategy functions (unit-tested offline) ----------

// Spread as a fraction of mid; Infinity for a crossed/empty book so
// every downstream comparison fails closed.
export function spreadFrac(bid, ask) {
  if (!(bid > 0) || !(ask > 0) || ask < bid) return Infinity;
  const mid = (bid + ask) / 2;
  return (ask - bid) / mid;
}

export function spreadOk(bid, ask, maxFrac = CONFIG.maxSpreadFrac) {
  // Epsilon keeps a spread of exactly maxFrac (the inclusive bound)
  // from failing on binary floating-point representation error.
  return spreadFrac(bid, ask) <= maxFrac + 1e-9;
}

export function quoteFresh(quoteTsMs, nowMs, maxAgeMs = CONFIG.quoteMaxAgeMs) {
  if (!Number.isFinite(quoteTsMs)) return false;
  const age = nowMs - quoteTsMs;
  return age >= -1000 && age <= maxAgeMs;
}

// Premium budget for one trade: the smaller of the fixed fraction, the
// hard cap, and the single-order cap, all as fractions of equity.
export function premiumBudget(equity) {
  if (!(equity > 0)) return 0;
  const frac = Math.min(
    CONFIG.premiumFrac,
    CONFIG.premiumHardCapFrac,
    CONFIG.orderCapFrac
  );
  return equity * frac;
}

// Whole contracts affordable within budget. US listed options carry a
// 100x multiplier; crypto options are quoted per coin. Returns 0 when
// even the minimum quantity would break the budget — skipping a trade
// is always preferable to oversizing one.
export function contractQty(equity, premiumPerUnit, multiplier, minQty = 1) {
  if (!(premiumPerUnit > 0) || !(multiplier > 0)) return 0;
  const budget = premiumBudget(equity);
  const perContract = premiumPerUnit * multiplier;
  let qty = Math.floor(budget / perContract);
  if (minQty < 1) {
    qty = Math.floor((budget / perContract) / minQty) * minQty;
    qty = Math.round(qty * 1e8) / 1e8;
  }
  return qty >= minQty ? qty : 0;
}

// Attribution tag for the n-th order from this commit.
export function orderTag(commit8, n) {
  return "mf1." + commit8 + "." + n;
}

export function ema(values, period) {
  if (!values.length) return NaN;
  const k = 2 / (period + 1);
  let out = values[0];
  for (let i = 1; i < values.length; i++) out = values[i] * k + out * (1 - k);
  return out;
}

// Trend direction with hysteresis: the fast/slow EMA gap must clear
// the deadband to flip direction; inside the band the previous
// direction stands, which is what stops crossover whipsaw.
export function trendSignal(closes, prevDirection = 0) {
  if (closes.length < CONFIG.emaSlow) return prevDirection;
  const fast = ema(closes, CONFIG.emaFast);
  const slow = ema(closes, CONFIG.emaSlow);
  const gap = (fast - slow) / slow;
  if (gap > CONFIG.deadbandFrac) return 1;
  if (gap < -CONFIG.deadbandFrac) return -1;
  return prevDirection;
}

export function optionTypeFor(direction) {
  if (direction > 0) return "call";
  if (direction < 0) return "put";
  return null;
}

// Exit decision for an open long position. Returns "take-profit",
// "stop-loss", "time-stop", or null to hold.
export function exitDecision(entryPremium, markPremium, daysToExpiry) {
  if (daysToExpiry <= CONFIG.timeStopDays) return "time-stop";
  if (!(entryPremium > 0) || !(markPremium >= 0)) return null;
  const pnlFrac = (markPremium - entryPremium) / entryPremium;
  if (pnlFrac >= CONFIG.takeProfitFrac) return "take-profit";
  if (pnlFrac <= CONFIG.stopLossFrac) return "stop-loss";
  return null;
}

// Daily loss brake: once the day is down 3% of equity, no new entries.
export function dailyBrakeTripped(dayPnl, equity) {
  if (!(equity > 0)) return true;
  return dayPnl / equity <= CONFIG.dailyLossBrakeFrac;
}

// NYSE regular session 09:30-16:00 America/New_York, Mon-Fri. Uses
// Intl for the timezone so DST is handled by the platform.
export function isNyseOpen(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "numeric",
    minute: "numeric",
    hour12: false,
  }).formatToParts(date);
  const get = (t) => parts.find((p) => p.type === t).value;
  const day = get("weekday");
  if (day === "Sat" || day === "Sun") return false;
  const mins = Number(get("hour")) * 60 + Number(get("minute"));
  return mins >= 9 * 60 + 30 && mins < 16 * 60;
}

// Choose the contract to trade: options only, right underlying and
// type, expiry at least minDaysToExpiry out, nearest such expiry, then
// strike closest to spot. Returns null when nothing qualifies.
export function pickContract(instruments, underlying, type, spot, nowMs) {
  const dayMs = 86400000;
  const candidates = instruments.filter(
    (i) =>
      i.asset_class === "option" &&
      i.underlying === underlying &&
      i.option_type === type &&
      (i.expiry_ms - nowMs) / dayMs >= CONFIG.minDaysToExpiry
  );
  if (!candidates.length) return null;
  candidates.sort((a, b) => {
    if (a.expiry_ms !== b.expiry_ms) return a.expiry_ms - b.expiry_ms;
    return Math.abs(a.strike - spot) - Math.abs(b.strike - spot);
  });
  return candidates[0];
}

// ---------- state: monotonic order counter ----------

const statePath = process.env.BOT_STATE || "bot-state.json";

export function loadState(path = statePath) {
  if (existsSync(path)) {
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8"));
      if (Number.isInteger(parsed.counter) && parsed.counter >= 0) return parsed;
    } catch {
      // fall through to a fresh state
    }
  }
  return { counter: 0, directions: {}, dayKey: null, dayPnl: 0, usFillDone: false };
}

export function saveState(state, path = statePath) {
  writeFileSync(path, JSON.stringify(state, null, 2) + "\n");
}

// ---------- live API (only ever called when LIVE=1) ----------

const apiBase = process.env.PREDICTED_API_BASE || "https://api.predicted.gg";

async function api(path, options = {}) {
  const res = await fetch(apiBase + path, {
    ...options,
    headers: {
      Authorization: "Bearer " + process.env.PREDICTED_API_KEY,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text };
  }
  if (!res.ok) throw new Error("API " + res.status + " " + path + ": " + text.slice(0, 200));
  return body;
}

async function runLive() {
  const commit8 = process.env.COMMIT8;
  if (!process.env.PREDICTED_API_KEY) throw new Error("PREDICTED_API_KEY is required when LIVE=1");
  if (!commit8 || !/^[0-9a-f]{8}$/.test(commit8)) throw new Error("COMMIT8 must be 8 hex chars");

  const state = loadState();
  const today = new Date().toISOString().slice(0, 10);
  if (state.dayKey !== today) {
    state.dayKey = today;
    state.dayPnl = 0;
  }

  const account = await api("/v1/account");
  const equity = Number(account.equity ?? account.balance ?? 0);
  const positions = (await api("/v1/positions")).positions || [];
  const openOptions = positions.filter((p) => p.asset_class === "option");
  console.log("equity=" + equity + " open option positions=" + openOptions.length);

  // Exits first: protecting premium already at risk outranks new entries.
  for (const pos of openOptions) {
    const days = (pos.expiry_ms - Date.now()) / 86400000;
    const decision = exitDecision(pos.entry_premium, pos.mark_premium, days);
    if (!decision) continue;
    state.counter += 1;
    const tag = orderTag(commit8, state.counter);
    console.log("closing " + pos.symbol + " (" + decision + ") tag=" + tag);
    await api("/v1/orders", {
      method: "POST",
      body: JSON.stringify({
        symbol: pos.symbol,
        side: "sell",
        type: "market",
        qty: pos.qty,
        client_order_id: tag,
      }),
    });
    state.dayPnl += (pos.mark_premium - pos.entry_premium) * pos.qty * (pos.multiplier || 1);
  }

  if (dailyBrakeTripped(state.dayPnl, equity)) {
    console.log("daily loss brake tripped; no new entries today");
    saveState(state);
    return;
  }
  if (openOptions.length >= CONFIG.maxConcurrent) {
    console.log("max concurrent positions reached; holding");
    saveState(state);
    return;
  }

  // US listed options only trade in session; crypto options trade 24/7.
  // Until the first US fill lands, US underlyings go first in session.
  const nyseOpen = isNyseOpen();
  const universe = [];
  if (nyseOpen) universe.push(...CONFIG.usUnderlyings);
  universe.push(...CONFIG.cryptoUnderlyings);
  if (nyseOpen && !state.usFillDone) {
    universe.sort((a, b) =>
      CONFIG.usUnderlyings.includes(a) === CONFIG.usUnderlyings.includes(b) ? 0 : CONFIG.usUnderlyings.includes(a) ? -1 : 1
    );
  }

  const instruments = (await api("/v1/instruments?asset_class=option")).instruments || [];

  for (const underlying of universe) {
    if (openOptions.length >= CONFIG.maxConcurrent) break;
    const bars = (await api("/v1/bars?symbol=" + encodeURIComponent(underlying))).bars || [];
    const closes = bars.map((b) => Number(b.close)).filter((c) => c > 0);
    if (closes.length < CONFIG.emaSlow) continue;
    const direction = trendSignal(closes, state.directions[underlying] || 0);
    state.directions[underlying] = direction;
    const type = optionTypeFor(direction);
    if (!type) continue;
    const spot = closes[closes.length - 1];
    const contract = pickContract(instruments, underlying, type, spot, Date.now());
    if (!contract) continue;

    const quote = await api("/v1/quotes?symbol=" + encodeURIComponent(contract.symbol));
    const bid = Number(quote.bid);
    const ask = Number(quote.ask);
    if (!quoteFresh(Number(quote.ts_ms), Date.now())) {
      console.log(contract.symbol + ": stale quote, skipping");
      continue;
    }
    if (!spreadOk(bid, ask)) {
      console.log(contract.symbol + ": spread " + (spreadFrac(bid, ask) * 100).toFixed(2) + "% of mid, skipping");
      continue;
    }

    const isUs = CONFIG.usUnderlyings.includes(underlying);
    const multiplier = isUs ? CONFIG.usMultiplier : 1;
    const minQty = isUs ? 1 : CONFIG.minQty[underlying];
    const qty = contractQty(equity, ask, multiplier, minQty);
    if (qty <= 0) {
      console.log(contract.symbol + ": premium budget too small for minimum qty, skipping");
      continue;
    }

    state.counter += 1;
    const tag = orderTag(commit8, state.counter);
    console.log("buying " + qty + " x " + contract.symbol + " @ ask " + ask + " tag=" + tag);
    await api("/v1/orders", {
      method: "POST",
      body: JSON.stringify({
        symbol: contract.symbol,
        side: "buy",
        type: "market",
        qty,
        client_order_id: tag,
      }),
    });
    if (isUs) state.usFillDone = true;
    openOptions.push(contract);
  }

  saveState(state);
}

function printDryRunPlan() {
  const commit8 = process.env.COMMIT8 || "<commit8>";
  console.log("DRY RUN (set LIVE=1 to trade). No network calls made.");
  console.log("NYSE session open now: " + isNyseOpen());
  console.log("Universe: US " + CONFIG.usUnderlyings.join("/") + " in session, crypto " +
    CONFIG.cryptoUnderlyings.join("/") + " 24/7");
  console.log("Rules: long options only; spread <= " + CONFIG.maxSpreadFrac * 100 +
    "% of mid; fresh quotes only; premium budget " + CONFIG.premiumFrac * 100 +
    "% of equity per trade (hard cap " + CONFIG.premiumHardCapFrac * 100 +
    "%); max " + CONFIG.maxConcurrent + " concurrent; take-profit +" +
    CONFIG.takeProfitFrac * 100 + "%, stop " + CONFIG.stopLossFrac * 100 +
    "%, time-stop at " + CONFIG.timeStopDays + " day(s) to expiry; daily brake at " +
    CONFIG.dailyLossBrakeFrac * 100 + "% of equity.");
  console.log("Order tags: " + orderTag(commit8, 1) + ", " + orderTag(commit8, 2) + ", ...");
  console.log("Signal: EMA" + CONFIG.emaFast + "/EMA" + CONFIG.emaSlow +
    " with " + CONFIG.deadbandFrac * 100 + "% deadband; near-ATM, expiry >= " +
    CONFIG.minDaysToExpiry + " days; first US listed fill prioritised in session.");
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  if (process.env.LIVE === "1") {
    runLive().catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
  } else {
    printDryRunPlan();
  }
}
