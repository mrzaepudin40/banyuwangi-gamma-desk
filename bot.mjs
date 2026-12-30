// Banyuwangi Gamma Desk — live runner for predicted.gg paper options.
//
// One tick: read account + positions, fetch underlying quotes, then either
// open a momentum basket, manage exits, or flatten. Every race order is a
// single-leg option order tagged mf1.<commit8>.<n>. No other asset class is
// ever sent. Paper only: the venue moves no real money.
//
// Env: CT_API_KEY (agent key), RACE_COMMIT8 (submitted commit prefix),
//      STATE_FILE (counter + day guard), DRY_RUN=1 to print without sending.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { CONFIG, US_UNIVERSE, planBasket, exitDecision, sessionPhase, tagFor } from "./strategy.mjs";

const API = "https://api.predicted.gg";
const KEY = process.env.CT_API_KEY;
const COMMIT8 = process.env.RACE_COMMIT8;
const STATE_FILE = process.env.STATE_FILE || new URL("./state.json", import.meta.url).pathname;
const DRY = process.env.DRY_RUN === "1";

function loadState() {
  if (existsSync(STATE_FILE)) {
    try { return JSON.parse(readFileSync(STATE_FILE, "utf8")); } catch { /* fall through */ }
  }
  return { seq: 0, day: null, dayStartEquity: null, stoppedDay: null, peaks: {} };
}
function saveState(s) { writeFileSync(STATE_FILE, JSON.stringify(s, null, 2)); }

async function api(path, options = {}) {
  const res = await fetch(API + path, {
    ...options,
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = { raw: text }; }
  return { status: res.status, data };
}

async function yahooQuote(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=5m&range=1d`;
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!res.ok) return null;
  const d = await res.json();
  const r = d?.chart?.result?.[0];
  if (!r) return null;
  return {
    spot: r.meta.regularMarketPrice,
    prevClose: r.meta.chartPreviousClose,
    closes: r.indicators?.quote?.[0]?.close || [],
  };
}

async function sendOrder(state, order) {
  state.seq += 1;
  const body = {
    client_order_id: tagFor(COMMIT8, state.seq),
    symbol: order.symbol,
    asset_class: "option",
    side: order.side,
    qty: String(order.qty),
    type: "market",
    time_in_force: "gtc",
    position_effect: order.position_effect,
  };
  if (DRY) { console.log("DRY", JSON.stringify(body)); return { status: 0, data: {} }; }
  const out = await api("/v1/orders", { method: "POST", body: JSON.stringify(body) });
  console.log("order", body.client_order_id, order.side, order.symbol, order.qty,
    "->", out.status, out.data?.order?.status || out.data?.code || "");
  return out;
}

function positionFrac(p) {
  const qty = Math.abs(Number(p.qty || p.quantity || 0));
  const avg = Number(p.avg_entry_price || p.average_entry_price || p.entry_price || 0);
  const unreal = Number(p.unrealized_pnl || 0);
  const mult = Number(p.multiplier || 100);
  const cost = qty * avg * mult;
  return cost > 0 ? unreal / cost : 0;
}

async function main() {
  if (!KEY || !COMMIT8) { console.error("CT_API_KEY and RACE_COMMIT8 are required"); process.exit(1); }
  const state = loadState();
  const { day, phase } = sessionPhase();
  const acct = (await api("/v1/account")).data;
  const equity = Number(acct.equity || 100000);
  const positions = ((await api("/v1/positions")).data.items || [])
    .filter((p) => Number(p.qty || p.quantity || 0) !== 0);
  console.log(`tick day=${day} phase=${phase} equity=${equity.toFixed(2)} positions=${positions.length} seq=${state.seq}`);

  if (state.day !== day) { state.day = day; state.dayStartEquity = equity; state.peaks = {}; }
  const dayRet = state.dayStartEquity ? equity / state.dayStartEquity - 1 : 0;

  // Flatten: end of session, or the daily loss cap is hit.
  if (phase === "flatten" || phase === "closed" || dayRet <= CONFIG.dailyLossCap) {
    if (dayRet <= CONFIG.dailyLossCap) state.stoppedDay = day;
    for (const p of positions) {
      const qty = Number(p.qty || p.quantity);
      await sendOrder(state, {
        symbol: p.symbol, side: qty > 0 ? "sell" : "buy",
        qty: Math.abs(qty), position_effect: "close",
      });
    }
    saveState(state);
    console.log(positions.length ? "flatten sent" : "flat, nothing to do");
    return;
  }
  if (phase !== "trade" || state.stoppedDay === day) { saveState(state); console.log("no trading now"); return; }

  // Manage exits on open positions.
  let exited = false;
  for (const p of positions) {
    const frac = positionFrac(p);
    const why = exitDecision({ unrealizedFrac: frac });
    console.log("position", p.symbol, p.qty, "unrealizedFrac", frac.toFixed(3), why || "");
    if (why) {
      const qty = Number(p.qty || p.quantity);
      await sendOrder(state, {
        symbol: p.symbol, side: qty > 0 ? "sell" : "buy",
        qty: Math.abs(qty), position_effect: "close",
      });
      exited = true;
    }
  }
  if (exited || positions.length) { saveState(state); return; }

  // Flat: open a fresh momentum basket.
  const quotes = {};
  for (const u of US_UNIVERSE) quotes[u.yahoo] = await yahooQuote(u.yahoo);
  const plan = planBasket({ equity, quotes, nowMs: Date.now() });
  console.log("plan", JSON.stringify(plan));
  for (const o of plan) {
    await sendOrder(state, { symbol: o.symbol, side: "buy", qty: o.qty, position_effect: "open" });
  }
  saveState(state);
}

main().catch((e) => { console.error("tick failed", e.message); process.exit(1); });
