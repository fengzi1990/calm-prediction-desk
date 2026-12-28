import { test } from "node:test";
import assert from "node:assert";
import { orderLabel, bindNonce, riskGate } from "../lib.ts";
import { predFilter, predExit, predSize, parseInstruments } from "../strategy.ts";

test("order label and bind nonce", () => {
  assert.equal(orderLabel("0123ABCD", 7), "mf1.0123abcd.7");
  assert.match(bindNonce("predicted-predictions-week-01","a","b"), /^mf1:[a-z2-7]{40}$/);
});
test("risk gate", () => {
  const before = new Date("2026-12-28T00:00:00+08:00");
  assert.equal(riskGate({equity:100000, dayPnl:0, now:before}).allowNew, true);
  assert.equal(riskGate({equity:100000, dayPnl:-151, now:before}).allowNew, false);
});
test("candidate filter: price band and settle distance", () => {
  const now = Date.now();
  const out = predFilter([
    {symbol:"A", price:0.72, settleMs: now+96*3600_000},
    {symbol:"B", price:0.30, settleMs: now+96*3600_000},
    {symbol:"C", price:0.90, settleMs: now+96*3600_000},
    {symbol:"D", price:0.70, settleMs: now+10*3600_000},
  ], now);
  assert.deepEqual(out.map(x=>x.symbol), ["A"]);
});
test("exit rules and sizing caps", () => {
  const now = Date.now();
  assert.ok(predExit(0.70, 0.77, now, null, now)?.startsWith("take"));
  assert.ok(predExit(0.70, 0.61, now, null, now)?.startsWith("stop"));
  assert.equal(predExit(0.70, 0.72, now, now+96*3600_000, now), null);
  assert.equal(predSize(100000, 2900), 0);
  assert.ok(predSize(100000, 0) <= 800);
});
test("parse instruments defensive", () => {
  const out = parseInstruments({instruments:[{symbol:"X-YES", price:"0.7", end_date:"2027-01-10T00:00:00Z"}]});
  assert.equal(out[0].symbol, "X-YES");
  assert.equal(out[0].price, 0.7);
});
