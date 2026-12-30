// Banyuwangi Gamma Desk — pure strategy helpers (no I/O, fully testable).
//
// Race shape: five NYSE sessions scored by annualized MPPM at gamma = 10.
// That measure punishes a deep down day far more than it rewards a spike, so
// the desk buys defined-risk long premium only, sizes by premium at risk
// (never by notional), takes profit into strength, cuts losers early, and
// goes flat before every close so no overnight gap can rewrite a good day.

export const US_UNIVERSE = [
  { underlying: "SPY", yahoo: "SPY", strikeStep: 1, iv: 0.16, weight: 1.0 },
  { underlying: "QQQ", yahoo: "QQQ", strikeStep: 1, iv: 0.20, weight: 1.0 },
  { underlying: "IWM", yahoo: "IWM", strikeStep: 0.5, iv: 0.20, weight: 0.7 },
  { underlying: "DIA", yahoo: "DIA", strikeStep: 1, iv: 0.15, weight: 0.6 },
];

export const CONFIG = {
  version: 1,
  premiumBudgetFrac: 0.10, // total premium at risk, fraction of equity
  maxOrderFrac: 0.20, // venue cap is 25%; stay inside it
  signalThreshold: 0.0012, // |momentum| needed to open a name
  takeProfit: 0.30,
  stopLoss: -0.20,
  dailyLossCap: -0.03, // flatten and stop for the day below this
  usExpiry: "270108", // Fri 8 Jan 2027, after the deadline, no physical expiry risk
  flattenEtMinutes: 15 * 60 + 50, // 15:50 ET
  openEtMinutes: 9 * 60 + 35, // let the opening print settle
};

export function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const poly = t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const p = 1 - Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI) * poly;
  return x >= 0 ? p : 1 - p;
}

// Black-Scholes premium estimate used only for sizing; the venue fills at ask.
export function bsPrice({ spot, strike, years, iv, type }) {
  if (years <= 0) return Math.max(0, type === "call" ? spot - strike : strike - spot);
  const vol = iv * Math.sqrt(years);
  const d1 = (Math.log(spot / strike) + 0.5 * iv * iv * years) / vol;
  const d2 = d1 - vol;
  return type === "call"
    ? spot * normCdf(d1) - strike * normCdf(d2)
    : strike * normCdf(-d2) - spot * normCdf(-d1);
}

export function roundStrike(spot, step) {
  return Math.round(spot / step) * step;
}

export function occSymbol(underlying, expiryYYMMDD, type, strike) {
  const cp = type === "call" ? "C" : "P";
  const k = String(Math.round(strike * 1000)).padStart(8, "0");
  return `${underlying}${expiryYYMMDD}${cp}${k}`;
}

// Momentum from a 5-minute close series: recent drift plus day drift.
export function momentum(closes, prevClose) {
  const clean = closes.filter((c) => typeof c === "number" && c > 0);
  if (clean.length < 3 || !prevClose) return 0;
  const last = clean[clean.length - 1];
  const back = clean[Math.max(0, clean.length - 7)]; // ~30 minutes ago
  const recent = last / back - 1;
  const day = last / prevClose - 1;
  return 0.65 * recent + 0.35 * day;
}

export function yearsToExpiry(nowMs, expiryUtcMs) {
  return Math.max(0.0005, (expiryUtcMs - nowMs) / (365.25 * 24 * 3600 * 1000));
}

// Plan one basket. Returns orders with estimated premium; the runner sends
// them as single-leg market orders tagged mf1.<commit8>.<n>.
export function planBasket({ equity, quotes, nowMs, config = CONFIG }) {
  const expiryUtcMs = Date.UTC(2027, 0, 8, 21, 0, 0);
  const years = yearsToExpiry(nowMs, expiryUtcMs);
  const signals = [];
  for (const u of US_UNIVERSE) {
    const q = quotes[u.yahoo];
    if (!q || !q.spot) continue;
    const m = momentum(q.closes || [], q.prevClose);
    if (Math.abs(m) < config.signalThreshold) continue;
    signals.push({ ...u, spot: q.spot, momentum: m, type: m > 0 ? "call" : "put" });
  }
  if (!signals.length) return [];
  const totalWeight = signals.reduce((s, x) => s + x.weight * (1 + Math.min(2, Math.abs(x.momentum) * 120)), 0);
  const budget = equity * config.premiumBudgetFrac;
  const orders = [];
  for (const s of signals) {
    const share = (s.weight * (1 + Math.min(2, Math.abs(s.momentum) * 120))) / totalWeight;
    const premiumTarget = Math.min(budget * share, equity * config.maxOrderFrac);
    const strike = roundStrike(s.spot, s.strikeStep);
    const est = Math.max(0.05, bsPrice({ spot: s.spot, strike, years, iv: s.iv, type: s.type }));
    const contracts = Math.max(1, Math.floor(premiumTarget / (est * 100)));
    orders.push({
      symbol: occSymbol(s.underlying, config.usExpiry, s.type, strike),
      underlying: s.underlying,
      type: s.type,
      strike,
      qty: contracts,
      estPremium: contracts * est * 100,
      momentum: s.momentum,
    });
  }
  return orders;
}

export function exitDecision({ unrealizedFrac, config = CONFIG }) {
  if (unrealizedFrac >= config.takeProfit) return "take_profit";
  if (unrealizedFrac <= config.stopLoss) return "stop_loss";
  return null;
}

export function tagFor(commit8, n) {
  return `mf1.${commit8}.${n}`;
}

// NYSE session phase in America/New_York for the race days.
export const RACE_DAYS = ["2026-12-30", "2026-12-31", "2027-01-04"];
export function sessionPhase(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t).value;
  const day = `${get("year")}-${get("month")}-${get("day")}`;
  const minutes = Number(get("hour")) * 60 + Number(get("minute"));
  if (!RACE_DAYS.includes(day)) return { day, minutes, phase: "closed" };
  if (minutes < CONFIG.openEtMinutes) return { day, minutes, phase: "preopen" };
  if (minutes >= CONFIG.flattenEtMinutes) return { day, minutes, phase: "flatten" };
  return { day, minutes, phase: "trade" };
}
