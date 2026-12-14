import { runBot, LAMPORTS_PER_SOL } from './vendor/makefun-bot.ts';
import type { BotState, Batch, Curve, OrderInput } from './vendor/makefun-bot.ts';

// All time is replay slot time. No external inputs or pseudo-random decisions.
const SOL = Number(LAMPORTS_PER_SOL);
type Tick = { slot: number; buy: boolean; sol: number; user: string; price: number };
type Tape = { ticks: Tick[]; first: number; last: number; feeBps: number };
type Life = { entry: number; peak: number; entryPrice: number; lastAddPrice: number; probe: boolean; adds: number };
const tapes = new Map<string, Tape>();
const lives = new Map<string, Life>();
const cooldown = new Map<string, number>();
const bought = new Map<string, bigint>();
const sold = new Map<string, bigint>();
const qualified = new Set<string>();
let firstSlot = -1;
let highEquity = 0;
let stopped = false;
let lastProbe = -1000000;

function price(c: Curve): number {
  return Number(c.virtual_quote_reserves) / Math.max(1, Number(c.virtual_token_reserves));
}
function liquidation(s: BotState, mint: string, tokens: bigint): bigint {
  const c = s.curves.get(mint);
  if (!c || c.virtual_token_reserves <= 0n) return 0n;
  let gross = tokens * c.virtual_quote_reserves / (c.virtual_token_reserves + tokens);
  if (gross > c.real_quote_reserves) gross = c.real_quote_reserves;
  const fee = tapes.get(mint)?.feeBps ?? (s.hello.fees.protocol_bps_fallback + s.hello.fees.creator_bps_fallback);
  const net = gross * BigInt(Math.max(0, 10000 - fee)) / 10000n - s.txFeeLamports();
  return net > 0n ? net : 0n;
}
function signal(t: Tape, slot: number) {
  const recent = t.ticks.filter(x => x.slot > slot - 40);
  const before = t.ticks.filter(x => x.slot <= slot - 40 && x.slot > slot - 80);
  const net = recent.reduce((a, x) => a + (x.buy ? x.sol : -x.sol), 0);
  const oldNet = before.reduce((a, x) => a + (x.buy ? x.sol : -x.sol), 0);
  const volume = recent.reduce((a, x) => a + x.sol, 0);
  const buyers = new Set(recent.filter(x => x.buy).map(x => x.user)).size;
  const start = recent[0]?.price ?? 0;
  const end = recent[recent.length - 1]?.price ?? 0;
  const high = Math.max(0, ...t.ticks.map(x => x.price));
  const growth = start > 0 ? end / start : 0;
  return { net, oldNet, volume, buyers, growth, nearHigh: high > 0 ? end / high : 0 };
}

runBot({
  onBatch(s: BotState, batch: Batch): OrderInput[] {
    if (firstSlot < 0) firstSlot = batch.slot;
    const touched = new Set<string>();
    for (const f of batch.fills) {
      if (f.status !== 'filled') continue;
      const amount = BigInt(f.quote_lamports);
      const totals = f.side === 'buy' ? bought : sold;
      totals.set(f.mint, (totals.get(f.mint) ?? 0n) + amount);
      if ((bought.get(f.mint) ?? 0n) >= 10000000n && (sold.get(f.mint) ?? 0n) >= 10000000n) qualified.add(f.mint);
      if (f.side === 'buy') {
        const life = lives.get(f.mint);
        if (life && life.entry < 0) life.entry = f.slot;
      }
      if (f.side === 'sell' && !s.positions.has(f.mint)) {
        lives.delete(f.mint);
        cooldown.set(f.mint, batch.slot + 900);
      }
    }
    for (const e of batch.events) {
      if (e.event !== 'TradeEvent') continue;
      let t = tapes.get(e.mint);
      if (!t) {
        t = { ticks: [], first: e.slot, last: e.slot, feeBps: s.hello.fees.protocol_bps_fallback + s.hello.fees.creator_bps_fallback };
        tapes.set(e.mint, t);
      }
      t.last = e.slot;
      t.feeBps = Math.min(10000, Number(e.fee_basis_points) + Number(e.creator_fee_basis_points));
      t.ticks = t.ticks.filter(x => x.slot > batch.slot - 120);
      t.ticks.push({ slot: e.slot, buy: e.is_buy, sol: Number(e.quote_amount) / SOL, user: e.user,
        price: Number(e.virtual_quote_reserves) / Math.max(1, Number(e.virtual_token_reserves)) });
      touched.add(e.mint);
    }
    // Marks account for simulated own-flow. Keep them when no newer trade supersedes them.
    for (const mark of batch.marks) {
      const c = s.curves.get(mark.mint);
      if (c && mark.slot >= c.reserves_slot) {
        c.virtual_quote_reserves = BigInt(mark.virtual_quote_reserves);
        c.virtual_token_reserves = BigInt(mark.virtual_token_reserves);
        c.real_quote_reserves = BigInt(mark.real_quote_reserves);
        c.real_token_reserves = BigInt(mark.real_token_reserves);
      }
    }
    const busy = new Set([...s.pending.values()].map(p => p.order.mint));
    let equity = Number(s.cash) / SOL;
    let exposure = 0;
    for (const [mint, h] of s.positions) {
      equity += Number(liquidation(s, mint, h.token_amount)) / SOL;
      exposure += Number(h.cost_lamports) / SOL;
    }
    for (const p of s.pending.values()) if (p.order.side === 'buy') exposure += Number(p.order.quote_lamports) / SOL;
    highEquity = Math.max(highEquity, Number(s.hello.capital.lamports) / SOL, equity);
    if (equity < highEquity * 0.78) stopped = true;
    const orders: OrderInput[] = [];
    let free = s.freeCashLamports();
    const fee = s.txFeeLamports();
    const limit = s.hello.caps.max_orders_per_batch;
    for (const [mint, h] of s.positions) {
      const c = s.curves.get(mint);
      if (!c || c.complete) continue;
      let life = lives.get(mint);
      if (!life) {
        life = { entry: batch.slot, peak: 1, entryPrice: price(c), lastAddPrice: price(c), probe: false, adds: 0 };
        lives.set(mint, life);
      }
      const ratio = Number(liquidation(s, mint, h.token_amount)) / Math.max(1, Number(h.cost_lamports));
      life.peak = Math.max(life.peak, ratio);
      const age = batch.slot - Math.max(firstSlot, life.entry);
      const t = tapes.get(mint);
      const momentum = t ? signal(t, batch.slot) : null;
      const trail = life.peak >= 1.25 && ratio < life.peak * 0.85;
      const lock = (life.peak >= 1.60 && ratio < 1.30) || (life.peak >= 1.35 && ratio < 1.10);
      const timeExit = age >= (life.probe ? 110 : 750);
      const flowExit = age > 35 && momentum && momentum.net < -0.6 && ratio < life.peak * 0.94;
      const stale = t && batch.slot - t.last > 180;
      if (busy.has(mint) || orders.length >= limit) continue;
      if (stopped || ratio <= 0.82 || trail || lock || timeExit || flowExit || stale || ratio >= 2.2) {
        if (free >= fee) {
          orders.push({ side: 'sell', mint, token_amount: h.token_amount, max_slippage_bps: 1800 });
          busy.add(mint); free -= fee;
        }
      }
    }
    let slots = Math.min(8, s.hello.caps.max_open_positions) - s.committedPositionCount();
    const candidates = [...touched].map(mint => ({ mint, t: tapes.get(mint)! }))
      .map(x => ({ ...x, sig: signal(x.t, batch.slot) }))
      .sort((a, b) => (b.sig.net * Math.min(b.sig.buyers, 8) - a.sig.net * Math.min(a.sig.buyers, 8)) || a.mint.localeCompare(b.mint, 'en'));
    for (const { mint, t, sig } of candidates) {
      if (stopped || orders.length >= limit || busy.has(mint) || exposure >= 2.4) continue;
      const c = s.curves.get(mint)!;
      if (!c || c.complete || c.real_quote_reserves < 8000000000n || c.real_quote_reserves > 70000000000n) continue;
      if (batch.slot - (c.created_slot ?? t.first) < 65 || batch.slot < (cooldown.get(mint) ?? 0)) continue;
      const strong = sig.buyers >= 4 && sig.net >= 0.45 && sig.net > Math.max(0.1, sig.oldNet * 1.15)
        && sig.growth >= 1.025 && sig.growth < 1.35 && sig.nearHigh >= 0.96 && sig.net / Math.max(0.01, sig.volume) >= 0.35;
      const h = s.positions.get(mint);
      const life = lives.get(mint);
      let amount = 0n;
      let probe = false;
      if (h) {
        if (!strong || !life || life.probe || life.adds >= 2 || price(c) < life.lastAddPrice * 1.12
          || liquidation(s, mint, h.token_amount) * 100n < h.cost_lamports * 110n) continue;
        amount = 80000000n;
        if (h.cost_lamports + amount > 350000000n) continue;
      } else {
        if (slots <= 0) continue;
        if (strong) amount = 100000000n;
        else if (qualified.size < 22 && !bought.has(mint) && batch.slot - lastProbe >= 24
          && sig.buyers >= 3 && sig.net >= 0.15 && sig.growth >= 1.005 && sig.growth < 1.20 && sig.nearHigh >= 0.97) {
          amount = 25000000n; probe = true;
        } else continue;
      }
      const cap = s.maxBuyLamports(mint);
      if (amount > cap) amount = cap;
      const budget = free - fee - 2000000000n;
      if (amount > budget) amount = budget;
      if (amount < 20000000n || exposure + Number(amount) / SOL > 2.4) continue;
      orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: 500 });
      busy.add(mint); free -= amount + fee; exposure += Number(amount) / SOL;
      if (h && life) { life.adds++; life.lastAddPrice = price(c); }
      else {
        slots--;
        lives.set(mint, { entry: -1, peak: 1, entryPrice: price(c), lastAddPrice: price(c), probe, adds: 0 });
        if (probe) lastProbe = batch.slot;
      }
    }
    // Bound inactive signal memory without changing any live lifecycle or participation totals.
    if (batch.seq % 512 === 0) {
      for (const [mint, t] of tapes) if (batch.slot - t.last > 2000 && !s.positions.has(mint) && !busy.has(mint)) tapes.delete(mint);
    }
    return orders;
  },
});
