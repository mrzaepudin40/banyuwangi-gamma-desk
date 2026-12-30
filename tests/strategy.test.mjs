import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bsPrice, roundStrike, occSymbol, momentum, planBasket, planCryptoBasket,
  exitDecision, tagFor, sessionPhase, isCryptoOption, CONFIG,
} from "../strategy.mjs";

test("bsPrice is positive and rises with spot for a call", () => {
  const a = bsPrice({ spot: 100, strike: 100, years: 0.03, iv: 0.2, type: "call" });
  const b = bsPrice({ spot: 105, strike: 100, years: 0.03, iv: 0.2, type: "call" });
  assert.ok(a > 0 && b > a);
});

test("put-call parity roughly holds", () => {
  const c = bsPrice({ spot: 100, strike: 100, years: 0.05, iv: 0.25, type: "call" });
  const p = bsPrice({ spot: 100, strike: 100, years: 0.05, iv: 0.25, type: "put" });
  assert.ok(Math.abs(c - p) < 0.01);
});

test("strike rounding and OCC symbol", () => {
  assert.equal(roundStrike(733.52, 1), 734);
  assert.equal(roundStrike(263.95, 0.5), 264);
  assert.equal(occSymbol("SPY", "270108", "call", 734), "SPY270108C00734000");
  assert.equal(occSymbol("IWM", "270108", "put", 263.5), "IWM270108P00263500");
});

test("momentum sign follows the drift", () => {
  const up = Array.from({ length: 20 }, (_, i) => 100 + i * 0.2);
  const down = Array.from({ length: 20 }, (_, i) => 104 - i * 0.2);
  assert.ok(momentum(up, 100) > 0);
  assert.ok(momentum(down, 104) < 0);
  assert.equal(momentum([], 100), 0);
});

test("planBasket respects the premium budget and order cap", () => {
  const quotes = {
    SPY: { spot: 734, prevClose: 736, closes: Array.from({ length: 20 }, (_, i) => 738 - i * 0.25) },
    QQQ: { spot: 673, prevClose: 675, closes: Array.from({ length: 20 }, (_, i) => 677 - i * 0.25) },
    IWM: { spot: 264, prevClose: 267, closes: Array.from({ length: 20 }, (_, i) => 267 - i * 0.2) },
    DIA: { spot: 501, prevClose: 504, closes: Array.from({ length: 20 }, (_, i) => 504 - i * 0.2) },
  };
  const plan = planBasket({ equity: 100000, quotes, nowMs: Date.UTC(2026, 11, 30, 16, 0), day: "2026-12-30" });
  assert.ok(plan.length >= 2);
  const total = plan.reduce((s, o) => s + o.estPremium, 0);
  assert.ok(total <= 100000 * CONFIG.premiumBudgetFrac * 1.15, `premium ${total}`);
  assert.ok(total >= 100000 * 0.12, `v2 budget should be brave, premium ${total}`);
  for (const o of plan) {
    assert.equal(o.type, "put");
    assert.ok(o.qty >= 1);
    assert.ok(o.estPremium <= 100000 * CONFIG.maxOrderFrac * 1.05);
    assert.match(o.symbol, /^(SPY|QQQ|IWM|DIA)261231P\d{8}$/);
  }
});

test("flat tape plans nothing", () => {
  const flat = { spot: 100, prevClose: 100, closes: Array(20).fill(100) };
  const plan = planBasket({
    equity: 100000, nowMs: Date.UTC(2026, 11, 30, 16, 0),
    quotes: { SPY: flat, QQQ: flat, IWM: flat, DIA: flat },
  });
  assert.equal(plan.length, 0);
});

test("crypto basket uses Deribit symbols and coin steps", () => {
  const quotes = {
    "BTC-USD": { spot: 48700, prevClose: 48000, closes: Array.from({ length: 20 }, (_, i) => 48000 + i * 40) },
    "ETH-USD": { spot: 1570, prevClose: 1536, closes: Array.from({ length: 20 }, (_, i) => 1540 + i * 2) },
  };
  const plan = planCryptoBasket({ equity: 100000, quotes, nowMs: Date.UTC(2026, 11, 30, 16, 0) });
  assert.equal(plan.length, 2);
  for (const o of plan) {
    assert.match(o.symbol, /^(BTC|ETH)_USDC-8JAN27-\d+-C$/);
    assert.ok(isCryptoOption(o.symbol));
    assert.ok(o.estPremium <= 100000 * CONFIG.maxOrderFrac);
  }
  const total = plan.reduce((s, o) => s + o.estPremium, 0);
  assert.ok(total <= 100000 * CONFIG.cryptoBudgetFrac * 1.1, `crypto premium ${total}`);
});

test("exit rules", () => {
  assert.equal(exitDecision({ unrealizedFrac: 0.46 }), "take_profit");
  assert.equal(exitDecision({ unrealizedFrac: -0.23 }), "stop_loss");
  assert.equal(exitDecision({ unrealizedFrac: 0.05 }), null);
  assert.equal(exitDecision({ unrealizedFrac: 0.10, peakFrac: 0.30 }), "trailing_stop");
  assert.equal(exitDecision({ unrealizedFrac: 0.20, peakFrac: 0.30 }), null);
});

test("order tag format", () => {
  assert.equal(tagFor("abcd1234", 7), "mf1.abcd1234.7");
});

test("session phase on race days", () => {
  // 2026-12-30 15:00 UTC = 10:00 ET, a race session.
  assert.equal(sessionPhase(new Date(Date.UTC(2026, 11, 30, 15, 0))).phase, "trade");
  // 2026-12-30 21:00 UTC = 16:00 ET, after the flatten line.
  assert.equal(sessionPhase(new Date(Date.UTC(2026, 11, 30, 21, 0))).phase, "flatten");
  // 2027-01-01 is a holiday, not a race day.
  assert.equal(sessionPhase(new Date(Date.UTC(2027, 0, 1, 15, 0))).phase, "closed");
});
