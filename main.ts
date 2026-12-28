import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PredictedClient, loadApiKey, orderLabel, riskGate, assertAssetClass } from "./lib.ts";
import { PRED, predFilter, predExit, predSize, parseInstruments } from "./strategy.ts";

// Entry behavior required by make.fun: copy PREDICTED.json to the output dir when present.
// Source is resolved from MAKEFUN_BOT_DIR or this file's directory, never the cwd,
// so the grader can run the bot from any working directory.
export function copyPredicted(): boolean {
  const botDir = process.env.MAKEFUN_BOT_DIR || dirname(fileURLToPath(import.meta.url));
  const src = join(botDir, "PREDICTED.json");
  if (!existsSync(src)) { console.log("PREDICTED.json not present yet (bind step pending)"); return false; }
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  const dest = join(outDir, "PREDICTED.json");
  try { mkdirSync(outDir, { recursive:true }); copyFileSync(src, dest); chmodSync(dest, 0o644); return true; }
  catch (e) { console.log(`copy to ${dest} failed (local run?):`, String(e)); return false; }
}

type Holding = { symbol:string; entry:number; openedAt:number; settleMs:number|null; qty:string; notional:number };
type State = { n:number; day:string; dayStartEquity:number; holdings:Holding[] };
function loadState(dir:string): State {
  try { return JSON.parse(readFileSync(`${dir}/state.json`,"utf8")); }
  catch { return { n:0, day:"", dayStartEquity:100000, holdings:[] }; }
}
function saveState(dir:string, s:State) {
  try { mkdirSync(dir,{recursive:true}); writeFileSync(`${dir}/state.json`, JSON.stringify(s,null,2)); }
  catch (e) { console.log("saveState failed (read-only fs?):", String(e)); }
}

export async function runOnce(opts:{dryRun:boolean; offline:boolean}) {
  const commit8 = process.env.COMMIT8 || "00000000";
  const stateDir = process.env.STATE_DIR || "./state";
  const state = loadState(stateDir);
  const client = new PredictedClient(loadApiKey(), opts.dryRun);
  let equity = 100000;
  if (!client.dryRun) {
    const acct:any = await client.account();
    equity = Number(acct.equity ?? acct.cash ?? equity);
    console.log("positions:", JSON.stringify(await client.positions()).slice(0,500));
  }
  const today = new Date().toISOString().slice(0,10);
  if (state.day !== today) { state.day = today; state.dayStartEquity = equity; }
  const gate = riskGate({ equity, dayPnl: equity - state.dayStartEquity });
  console.log(`equity=${equity} gate=${gate.reason} dryRun=${client.dryRun} holdings=${state.holdings.length}`);

  const now = Date.now();
  const cands = opts.offline
    ? [{ symbol:"DEMO-YES", price:0.72, settleMs: now + 96*3600_000 },
       { symbol:"DEMO-LOW", price:0.30, settleMs: now + 96*3600_000 },
       { symbol:"DEMO-SOON", price:0.70, settleMs: now + 10*3600_000 }]
    : parseInstruments(await client.instruments("prediction").catch(e=>{ console.log("instruments failed:",String(e)); return []; }));
  const priceOf = new Map(cands.map(c=>[c.symbol, c.price]));

  // Exits first.
  for (const h of [...state.holdings]) {
    const price = priceOf.get(h.symbol);
    if (price === undefined || !isFinite(price)) continue;
    const why = gate.flatten ? gate.reason : predExit(h.entry, price, h.openedAt, h.settleMs, now);
    if (why) {
      assertAssetClass("prediction", "prediction");
      state.n += 1;
      await client.placeOrder({ client_order_id: orderLabel(commit8, state.n), symbol:h.symbol, asset_class:"prediction",
        side:"sell", qty:h.qty, type:"market", time_in_force:"gtc", position_effect:"close" });
      console.log("close", h.symbol, why);
      state.holdings = state.holdings.filter(x=>x!==h);
    }
  }

  // Entries: filtered candidates, exposure and count caps.
  if (gate.allowNew) {
    const exposure = state.holdings.reduce((a,h)=>a+h.notional,0);
    for (const c of predFilter(cands, now)) {
      if (state.holdings.length >= PRED.maxContracts) break;
      if (state.holdings.some(h=>h.symbol===c.symbol)) continue;
      const size = predSize(equity, state.holdings.reduce((a,h)=>a+h.notional,0));
      if (size <= 0) break;
      assertAssetClass("prediction", "prediction");
      state.n += 1;
      const res:any = await client.placeOrder({ client_order_id: orderLabel(commit8, state.n), symbol:c.symbol, asset_class:"prediction",
        side:"buy", notional:String(size), type:"market", time_in_force:"gtc", position_effect:"open" });
      console.log("open", c.symbol, "@", c.price, "notional", size, JSON.stringify(res).slice(0,200));
      if (!client.dryRun) state.holdings.push({ symbol:c.symbol, entry:c.price, openedAt:now, settleMs:c.settleMs, qty:String(size/c.price), notional:size });
      if (opts.offline) break; // one demo order in dry-run
    }
    console.log("exposure before entries:", exposure);
  }
  saveState(stateDir, state);
  return state;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  copyPredicted();
  // Grader mode: an output dir is provided but no run flags, so only copy and exit.
  if (process.env.MAKEFUN_OUTPUT_DIR
    && !process.argv.includes("--once")
    && !process.argv.includes("--dry-run")
    && !process.argv.includes("--offline")) {
    // copy-only; fall through to exit 0 without trading or network access
  } else {
    const dryRun = process.argv.includes("--dry-run") || !loadApiKey();
    const offline = process.argv.includes("--offline");
    if (process.argv.includes("--once") || dryRun) {
      runOnce({ dryRun, offline }).then(()=>console.log("cycle done")).catch(e=>{ console.error(e); process.exit(1); });
    } else {
      console.log("Usage: node main.ts --once [--dry-run] [--offline]. Live mode requires PREDICTED_API_KEY or PREDICTED_KEY_FILE and COMMIT8 env.");
    }
  }
}
