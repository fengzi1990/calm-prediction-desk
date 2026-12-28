export const PRED = {
  priceMin: 0.60, priceMax: 0.85, minHoursToSettle: 48,
  perContractMin: 400, perContractMax: 800, maxContracts: 5, maxExposure: 3000,
  takeCents: 0.06, stopCents: -0.08, maxHoldHours: 72, exitBeforeSettleHours: 24,
};

export type PredCandidate = { symbol:string; price:number; settleMs:number|null; title?:string };

export function predFilter(cands: PredCandidate[], nowMs:number): PredCandidate[] {
  return cands.filter(c =>
    isFinite(c.price) && c.price >= PRED.priceMin && c.price <= PRED.priceMax &&
    (c.settleMs === null || c.settleMs - nowMs > PRED.minHoursToSettle*3600_000)
  ).sort((a,b)=>Math.abs(a.price-0.72)-Math.abs(b.price-0.72));
}

export function predExit(entryPrice:number, price:number, openedAtMs:number, settleMs:number|null, nowMs:number): string|null {
  const diff = price - entryPrice;
  if (diff >= PRED.takeCents) return `take +${(diff*100).toFixed(1)}c`;
  if (diff <= PRED.stopCents) return `stop ${(diff*100).toFixed(1)}c`;
  if (settleMs !== null && settleMs - nowMs <= PRED.exitBeforeSettleHours*3600_000) return "settle within 24h";
  if (nowMs - openedAtMs >= PRED.maxHoldHours*3600_000) return "max hold 72h";
  return null;
}

export function predSize(equity:number, currentExposure:number): number {
  const room = PRED.maxExposure - currentExposure;
  if (room < PRED.perContractMin) return 0;
  return Math.min(PRED.perContractMax, room, Math.max(PRED.perContractMin, equity*0.006));
}

// Defensive parsing of predicted.gg instruments payload (field names verified live before first order).
export function parseInstruments(payload:any): PredCandidate[] {
  const rows = Array.isArray(payload) ? payload : (payload?.instruments ?? payload?.data ?? []);
  const out: PredCandidate[] = [];
  for (const r of rows) {
    const symbol = r.symbol ?? r.id ?? r.ticker;
    const price = Number(r.price ?? r.last_price ?? r.mid ?? r.mark_price ?? NaN);
    const settleRaw = r.settle_at ?? r.end_date ?? r.expiry ?? r.close_time ?? null;
    const settleMs = settleRaw ? Date.parse(settleRaw) : null;
    if (symbol) out.push({ symbol:String(symbol), price, settleMs: settleMs && isFinite(settleMs) ? settleMs : null, title:r.title ?? r.name });
  }
  return out;
}

// Polymarket public Gamma API as cross-check price source.
export async function fetchPolymarket(): Promise<{question:string; prices:number[]; endMs:number|null}[]> {
  const url = "https://gamma-api.polymarket.com/markets?active=true&closed=false&limit=100&order=volume24hr&ascending=false";
  const res = await fetch(url);
  if (!res.ok) throw new Error(`polymarket gamma ${res.status}`);
  const rows:any[] = await res.json();
  return rows.map(r=>{
    let prices:number[] = [];
    try { prices = JSON.parse(r.outcomePrices ?? "[]").map(Number); } catch {}
    return { question:String(r.question ?? ""), prices, endMs: r.endDate ? Date.parse(r.endDate) : null };
  });
}
