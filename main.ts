// Deterministic Pump.fun bonding-curve trading bot (agent-fun/replay/v2)
// Iteration 4: Multi-buyer rebound confirmation (recent unique buyers in 15-slot window),
// stale-position exit, calibrated Tier-1 sizing, and micro-sized Tier-2 guardrail breadth.
// Pure Node.js 22 stdlib, zero external dependencies, zero network access.

import * as readline from 'node:readline';

const LAMPORTS_PER_SOL = 1_000_000_000n;
const BPS_DENOM = 10_000n;

interface HelloMsg {
  type: 'hello';
  protocol: string;
  seed: string;
  capital: { lamports: string };
  caps: {
    max_open_positions: number;
    max_order_bps_of_real_reserve: number;
    max_orders_per_batch: number;
    shorts: boolean;
    leverage: boolean;
  };
  latency_slots: number;
  fees: {
    protocol_bps_fallback: number;
    creator_bps_fallback: number;
    base_fee_lamports: string;
    priority_fee_lamports: string;
    failed_tx_bps: number;
  };
}

interface TradeEvent {
  event: 'TradeEvent';
  mint: string;
  sol_amount: string;
  token_amount: string;
  is_buy: boolean;
  user: string;
  timestamp: string;
  virtual_sol_reserves: string;
  virtual_token_reserves: string;
  real_sol_reserves: string;
  real_token_reserves: string;
  slot: number;
}

interface CreateEvent {
  event: 'CreateEvent';
  mint: string;
  user: string;
  creator?: string;
  slot: number;
}

interface CompleteEvent {
  event: 'CompleteEvent';
  mint: string;
  slot: number;
}

type ChainEvent = TradeEvent | CreateEvent | CompleteEvent;

interface Mark {
  mint: string;
  slot: number;
  virtual_token_reserves: string;
  virtual_quote_reserves: string;
  real_token_reserves: string;
  real_quote_reserves: string;
}

interface Fill {
  client_id: string;
  mint: string;
  side: 'buy' | 'sell';
  status: 'filled' | 'rejected' | 'failed';
  reason: string | null;
  decided_slot: number;
  slot: number;
  quote_lamports: string;
  token_amount: string;
  fee_lamports: string;
  tx_fee_lamports: string;
}

interface AccountPos {
  mint: string;
  token_amount: string;
  cost_lamports: string;
}

interface BatchMsg {
  type: 'batch';
  seq: number;
  slot: number;
  events: ChainEvent[];
  marks: Mark[];
  fills: Fill[];
  account: {
    cash_lamports: string;
    positions: AccountPos[];
  };
}

interface DoneMsg {
  type: 'done';
  seq: number;
  reason: string;
}

type HarnessMsg = HelloMsg | BatchMsg | DoneMsg;

interface BuyOrder {
  side: 'buy';
  client_id: string;
  mint: string;
  quote_lamports: string;
  max_slippage_bps: number;
}

interface SellOrder {
  side: 'sell';
  client_id: string;
  mint: string;
  token_amount: string;
  max_slippage_bps: number;
}

type Order = BuyOrder | SellOrder;

interface RecentBuy {
  slot: number;
  user: string;
  sol: number;
}

interface CoinStats {
  mint: string;
  createSlot: number;
  creator: string;
  creatorSold: boolean;
  complete: boolean;
  realSol: bigint;
  realTok: bigint;
  virtSol: bigint;
  virtTok: bigint;
  lastPrice: number;
  maxPrice: number;
  peakSlot: number;
  peakRealSol: bigint;
  buyers: Set<string>;
  recentBuys: RecentBuy[];
  lastBuySol: number;
  lastWasBuy: boolean;
  lastTradeSlot: number;
  entered: boolean;
}

interface PositionState {
  mint: string;
  entrySlot: number;
  entryPrice: number;
  peakPrice: number;
  tier: 1 | 2;
}

interface PendingOrder {
  clientId: string;
  mint: string;
  side: 'buy' | 'sell';
  reservedCash: bigint;
  tier?: 1 | 2;
}

// Strategy parameters (Iteration 4: Confirmed Dual-Tier Dip-Rebound)
const CFG = {
  // Tier 1: High-conviction deep-reserve rebound with multi-buyer confirmation
  t1MinPeakSol: 18n * LAMPORTS_PER_SOL,
  t1MinCurSol: 9n * LAMPORTS_PER_SOL,
  t1MinBuyers: 15,
  t1MinTriggerBuySol: 1.0,
  t1MinRecentBuyers: 2,
  t1MaxStake: 550_000_000n, // 0.55 SOL
  t1DdMin: 0.30,
  t1DdMax: 0.60,

  // Tier 2: Micro-sized mid-reserve rebound for 6h breadth (>=20 distinct mints guardrail)
  t2MinPeakSol: 5n * LAMPORTS_PER_SOL,
  t2MaxPeakSol: 18n * LAMPORTS_PER_SOL,
  t2MinCurSol: 2_200_000_000n, // 2.2 SOL
  t2MinBuyers: 6,
  t2MinTriggerBuySol: 0.35,
  t2MinRecentBuyers: 2,
  t2MaxStake: 14_000_000n, // 0.014 SOL (safely above 0.01 SOL guardrail)
  t2DdMin: 0.25,
  t2DdMax: 0.70,

  // Shared dip timing & confirmation window
  recentWindowSlots: 15,
  minSlotsSincePeak: 3,
  maxSlotsSincePeak: 450,

  // Execution & sizing
  minOrderLamports: 12_000_000n, // 0.012 SOL (> 0.01 SOL guardrail)
  reserveSafetyBps: 95,
  buySlippageBps: 3000,
  sellSlippageBps: 6000,

  // Exit & risk controls
  t1TakeProfitPct: 0.35,
  t1StopLossPct: 0.25,
  t1TrailActivatePct: 0.24,
  t1TrailDropPct: 0.12,
  t1StaleSlots: 90,
  t1MaxHoldSlots: 250,

  t2TakeProfitPct: 0.28,
  t2StopLossPct: 0.20,
  t2TrailActivatePct: 0.18,
  t2TrailDropPct: 0.10,
  t2StaleSlots: 70,
  t2MaxHoldSlots: 150,

  // Always keep 1 position slot reserved for Tier 1
  tier1ReservedSlots: 1,
  equityGuardRatio: 0.80,
};

let hello: HelloMsg | null = null;
let orderSeq = 0;
let peakEquity = 0n;

const coins = new Map<string, CoinStats>();
const posMeta = new Map<string, PositionState>();
const pending = new Map<string, PendingOrder>();

function nextClientId(prefix: string): string {
  orderSeq += 1;
  return `${prefix}${orderSeq}`;
}

function calcPrice(virtSol: bigint, virtTok: bigint): number {
  if (virtTok <= 0n || virtSol <= 0n) return 0;
  return Number(virtSol) / Number(virtTok);
}

function estimateSellValue(tokenAmt: bigint, virtSol: bigint, virtTok: bigint): bigint {
  if (tokenAmt <= 0n || virtSol <= 0n || virtTok <= 0n) return 0n;
  return (tokenAmt * virtSol) / (virtTok + tokenAmt);
}

function handleBatch(batch: BatchMsg): Order[] {
  if (!hello) return [];
  const { caps, fees } = hello;
  const txFee = BigInt(fees.base_fee_lamports) + BigInt(fees.priority_fee_lamports);
  const slot = batch.slot;

  // 1. Reconcile fills
  for (const fill of batch.fills) {
    const po = pending.get(fill.client_id);
    pending.delete(fill.client_id);
    if (fill.side === 'buy') {
      const c = coins.get(fill.mint);
      if (fill.status === 'filled') {
        const q = Number(fill.quote_lamports);
        const t = Number(fill.token_amount);
        const fillPrice = t > 0 ? q / t : (c ? c.lastPrice : 0);
        if (!posMeta.has(fill.mint)) {
          posMeta.set(fill.mint, {
            mint: fill.mint,
            entrySlot: fill.slot,
            entryPrice: fillPrice,
            peakPrice: Math.max(fillPrice, c ? c.lastPrice : fillPrice),
            tier: po?.tier ?? 1,
          });
        }
      } else if (c && (fill.status === 'failed' || fill.status === 'rejected')) {
        // Allow retry if a random tx failure or transient rejection blocked entry
        c.entered = false;
      }
    }
  }

  // 2. Update coin states from chain events (with intra-batch flow aggregation)
  const touchedMints: string[] = [];
  const touchedSet = new Set<string>();
  const batchMaxBuy = new Map<string, number>();
  const batchNetSol = new Map<string, number>();

  for (const ev of batch.events) {
    let c = coins.get(ev.mint);
    if (!c) {
      c = {
        mint: ev.mint,
        createSlot: ev.slot,
        creator: '',
        creatorSold: false,
        complete: false,
        realSol: 0n,
        realTok: 0n,
        virtSol: 0n,
        virtTok: 0n,
        lastPrice: 0,
        maxPrice: 0,
        peakSlot: ev.slot,
        peakRealSol: 0n,
        buyers: new Set<string>(),
        recentBuys: [],
        lastBuySol: 0,
        lastWasBuy: false,
        lastTradeSlot: ev.slot,
        entered: false,
      };
      coins.set(ev.mint, c);
    }

    if (ev.event === 'CreateEvent') {
      c.createSlot = ev.slot;
      c.creator = ev.creator ?? ev.user;
    } else if (ev.event === 'TradeEvent') {
      const solAmt = Number(ev.sol_amount) / 1e9;
      if (ev.is_buy) {
        c.buyers.add(ev.user);
        c.recentBuys.push({ slot: ev.slot, user: ev.user, sol: solAmt });
        c.lastWasBuy = true;
        c.lastBuySol = solAmt;
        const prevMax = batchMaxBuy.get(ev.mint) ?? 0;
        if (solAmt > prevMax) batchMaxBuy.set(ev.mint, solAmt);
        batchNetSol.set(ev.mint, (batchNetSol.get(ev.mint) ?? 0) + solAmt);
      } else {
        c.lastWasBuy = false;
        c.lastBuySol = 0;
        batchNetSol.set(ev.mint, (batchNetSol.get(ev.mint) ?? 0) - solAmt);
        if (c.creator && ev.user === c.creator) {
          c.creatorSold = true;
        }
      }
      c.realSol = BigInt(ev.real_sol_reserves);
      c.realTok = BigInt(ev.real_token_reserves);
      c.virtSol = BigInt(ev.virtual_sol_reserves);
      c.virtTok = BigInt(ev.virtual_token_reserves);
      c.lastPrice = calcPrice(c.virtSol, c.virtTok);
      if (c.lastPrice > c.maxPrice) {
        c.maxPrice = c.lastPrice;
        c.peakSlot = ev.slot;
      }
      if (c.realSol > c.peakRealSol) {
        c.peakRealSol = c.realSol;
      }
      c.lastTradeSlot = ev.slot;

      if (!touchedSet.has(ev.mint)) {
        touchedSet.add(ev.mint);
        touchedMints.push(ev.mint);
      }
    } else if (ev.event === 'CompleteEvent') {
      c.complete = true;
    }
  }

  // Update marks
  for (const m of batch.marks) {
    const c = coins.get(m.mint);
    if (c) {
      c.realSol = BigInt(m.real_quote_reserves);
      c.realTok = BigInt(m.real_token_reserves);
      c.virtSol = BigInt(m.virtual_quote_reserves);
      c.virtTok = BigInt(m.virtual_token_reserves);
      const p = calcPrice(c.virtSol, c.virtTok);
      if (p > 0) {
        c.lastPrice = p;
        if (p > c.maxPrice) c.maxPrice = p;
      }
    }
  }

  // 3. Account & equity tracking
  const cash = BigInt(batch.account.cash_lamports);
  const heldMap = new Map<string, AccountPos>();
  let posValue = 0n;
  for (const p of batch.account.positions) {
    const tok = BigInt(p.token_amount);
    if (tok <= 0n) continue;
    heldMap.set(p.mint, p);
    const c = coins.get(p.mint);
    if (c) {
      posValue += estimateSellValue(tok, c.virtSol, c.virtTok);
    }
  }

  // Prune posMeta for closed positions
  for (const mint of posMeta.keys()) {
    if (!heldMap.has(mint)) {
      posMeta.delete(mint);
    }
  }

  const equity = cash + posValue;
  if (equity > peakEquity) peakEquity = equity;

  const orders: Order[] = [];

  // Track pending sells & buys
  const pendingSellMints = new Set<string>();
  const pendingBuyMints = new Set<string>();
  let reservedCash = 0n;
  for (const po of pending.values()) {
    if (po.side === 'sell') pendingSellMints.add(po.mint);
    if (po.side === 'buy') {
      pendingBuyMints.add(po.mint);
      reservedCash += po.reservedCash;
    }
  }

  // 4. Exit management for open positions
  for (const [mint, pos] of heldMap) {
    if (orders.length >= caps.max_orders_per_batch) break;
    if (pendingSellMints.has(mint)) continue;

    const c = coins.get(mint);
    if (!c || c.complete) continue;

    const tokAmt = BigInt(pos.token_amount);
    let meta = posMeta.get(mint);
    if (!meta) {
      meta = {
        mint,
        entrySlot: slot,
        entryPrice: c.lastPrice,
        peakPrice: c.lastPrice,
        tier: 1,
      };
      posMeta.set(mint, meta);
    }

    const curPrice = c.lastPrice;
    if (curPrice > meta.peakPrice) {
      meta.peakPrice = curPrice;
    }

    const gainPct = meta.entryPrice > 0 ? (curPrice - meta.entryPrice) / meta.entryPrice : 0;
    const dropFromPeak = meta.peakPrice > 0 ? (meta.peakPrice - curPrice) / meta.peakPrice : 0;
    const heldSlots = slot - meta.entrySlot;

    const tp = meta.tier === 1 ? CFG.t1TakeProfitPct : CFG.t2TakeProfitPct;
    const sl = meta.tier === 1 ? CFG.t1StopLossPct : CFG.t2StopLossPct;
    const trailAct = meta.tier === 1 ? CFG.t1TrailActivatePct : CFG.t2TrailActivatePct;
    const trailDrop = meta.tier === 1 ? CFG.t1TrailDropPct : CFG.t2TrailDropPct;
    const staleSlots = meta.tier === 1 ? CFG.t1StaleSlots : CFG.t2StaleSlots;
    const maxHold = meta.tier === 1 ? CFG.t1MaxHoldSlots : CFG.t2MaxHoldSlots;

    let shouldSell = false;
    if (gainPct >= tp) {
      shouldSell = true;
    } else if (gainPct <= -sl) {
      shouldSell = true;
    } else if (meta.peakPrice >= meta.entryPrice * (1 + trailAct) && dropFromPeak >= trailDrop) {
      shouldSell = true;
    } else if (heldSlots >= staleSlots && gainPct < 0.04) {
      shouldSell = true;
    } else if (heldSlots >= maxHold) {
      shouldSell = true;
    }

    if (shouldSell) {
      const maxSellTok = (c.realTok * BigInt(caps.max_order_bps_of_real_reserve)) / BPS_DENOM;
      const sellTok = maxSellTok > 0n && tokAmt > maxSellTok ? maxSellTok : tokAmt;
      if (sellTok > 0n) {
        const cid = nextClientId('s');
        orders.push({
          side: 'sell',
          client_id: cid,
          mint,
          token_amount: sellTok.toString(),
          max_slippage_bps: CFG.sellSlippageBps,
        });
        pending.set(cid, { clientId: cid, mint, side: 'sell', reservedCash: 0n });
        pendingSellMints.add(mint);
      }
    }
  }

  // 5. Entry evaluation (Prioritized Dual-Tier Dip-Rebound)
  const equityGuardTriggered = peakEquity > 0n && Number(equity) < Number(peakEquity) * CFG.equityGuardRatio;
  if (!equityGuardTriggered) {
    let freeCash = cash > reservedCash ? cash - reservedCash : 0n;
    const openOrPending = new Set<string>([...heldMap.keys(), ...pendingBuyMints]);
    let availableSlots = caps.max_open_positions - openOrPending.size;

    const candidates: Array<{ mint: string; tier: 1 | 2; targetStake: bigint; c: CoinStats }> = [];

    for (const mint of touchedMints) {
      const c = coins.get(mint);
      if (!c || c.complete || c.entered || openOrPending.has(mint)) continue;
      if (c.maxPrice <= 0) continue;

      const maxBuy = batchMaxBuy.get(mint) ?? 0;
      const netFlow = batchNetSol.get(mint) ?? 0;
      if (maxBuy <= 0 || netFlow <= 0) continue;

      const dd = (c.maxPrice - c.lastPrice) / c.maxPrice;
      const sincePeak = slot - c.peakSlot;
      if (sincePeak < CFG.minSlotsSincePeak || sincePeak > CFG.maxSlotsSincePeak) continue;

      // Prune stale recent buys and count unique recent buyers
      while (c.recentBuys.length > 0 && slot - c.recentBuys[0].slot > CFG.recentWindowSlots) {
        c.recentBuys.shift();
      }
      const recentBuyerSet = new Set<string>();
      for (const rb of c.recentBuys) recentBuyerSet.add(rb.user);
      const uniqueRecentBuyers = recentBuyerSet.size;

      if (
        c.peakRealSol >= CFG.t1MinPeakSol &&
        c.realSol >= CFG.t1MinCurSol &&
        c.buyers.size >= CFG.t1MinBuyers &&
        uniqueRecentBuyers >= CFG.t1MinRecentBuyers &&
        dd >= CFG.t1DdMin &&
        dd <= CFG.t1DdMax &&
        maxBuy >= CFG.t1MinTriggerBuySol
      ) {
        candidates.push({ mint, tier: 1, targetStake: CFG.t1MaxStake, c });
      } else if (
        c.peakRealSol >= CFG.t2MinPeakSol &&
        c.peakRealSol < CFG.t2MaxPeakSol &&
        c.realSol >= CFG.t2MinCurSol &&
        c.buyers.size >= CFG.t2MinBuyers &&
        uniqueRecentBuyers >= CFG.t2MinRecentBuyers &&
        dd >= CFG.t2DdMin &&
        dd <= CFG.t2DdMax &&
        maxBuy >= CFG.t2MinTriggerBuySol
      ) {
        candidates.push({ mint, tier: 2, targetStake: CFG.t2MaxStake, c });
      }
    }

    // Prioritize Tier 1 over Tier 2 deterministically (preserving event order within tier)
    candidates.sort((a, b) => a.tier - b.tier);

    for (const cand of candidates) {
      if (orders.length >= caps.max_orders_per_batch || availableSlots <= 0) break;
      if (cand.tier === 2 && availableSlots <= CFG.tier1ReservedSlots) continue;

      const maxCap = (cand.c.realSol * BigInt(caps.max_order_bps_of_real_reserve) * BigInt(CFG.reserveSafetyBps)) / (BPS_DENOM * 100n);
      const orderAmt = maxCap < cand.targetStake ? maxCap : cand.targetStake;
      if (orderAmt < CFG.minOrderLamports) continue;
      if (freeCash < orderAmt + txFee * 2n) continue;

      const cid = nextClientId('b');
      orders.push({
        side: 'buy',
        client_id: cid,
        mint: cand.mint,
        quote_lamports: orderAmt.toString(),
        max_slippage_bps: CFG.buySlippageBps,
      });
      cand.c.entered = true;
      const reserve = orderAmt + txFee;
      pending.set(cid, { clientId: cid, mint: cand.mint, side: 'buy', reservedCash: reserve, tier: cand.tier });
      freeCash -= reserve;
      availableSlots -= 1;
      openOrPending.add(cand.mint);
    }
  }

  return orders;
}

async function main(): Promise<void> {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    const msg = JSON.parse(line) as HarnessMsg;
    if (msg.type === 'hello') {
      hello = msg;
      peakEquity = BigInt(msg.capital.lamports);
    } else if (msg.type === 'batch') {
      const orders = handleBatch(msg);
      process.stdout.write(JSON.stringify({ type: 'reply', seq: msg.seq, orders }) + '\n');
    } else if (msg.type === 'done') {
      break;
    }
  }
}

await main();
