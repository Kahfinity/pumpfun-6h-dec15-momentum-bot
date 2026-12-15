// Deterministic Pump.fun bonding-curve trading bot (agent-fun/replay/v2)
// Iteration 1: Baseline high-conviction early climb + stop-loss / trailing-stop / time-stop.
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
  buys: number;
  sells: number;
  buySol: number;
  sellSol: number;
  lastTradeSlot: number;
  entered: boolean;
}

interface PositionState {
  mint: string;
  entrySlot: number;
  entryPrice: number;
  peakPrice: number;
  lastActiveSlot: number;
}

interface PendingOrder {
  clientId: string;
  mint: string;
  side: 'buy' | 'sell';
  reservedCash: bigint;
}

// Strategy parameters (Iteration 1 baseline)
const CFG = {
  minRealSol: 12n * LAMPORTS_PER_SOL,
  maxRealSol: 70n * LAMPORTS_PER_SOL,
  maxAgeSlots: 60,
  maxSellsAtEntry: 6,
  minBuyVolShare: 0.72,
  minAvgBuySol: 1.2,
  minOrderLamports: 15_000_000n, // 0.015 SOL (> 0.01 SOL guardrail)
  maxOrderLamports: 400_000_000n, // 0.40 SOL
  reserveSafetyBps: 90, // 90% of max_order_bps_of_real_reserve
  buySlippageBps: 1500,
  sellSlippageBps: 5000,
  stopLossPct: 0.16,
  trailActivatePct: 0.25,
  trailDropPct: 0.14,
  staleSlots: 120,
  maxHoldSlots: 500,
  equityGuardRatio: 0.72,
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
    pending.delete(fill.client_id);
    if (fill.status === 'filled' && fill.side === 'buy') {
      const c = coins.get(fill.mint);
      const q = Number(fill.quote_lamports);
      const t = Number(fill.token_amount);
      const fillPrice = t > 0 ? q / t : (c ? c.lastPrice : 0);
      const existing = posMeta.get(fill.mint);
      if (!existing) {
        posMeta.set(fill.mint, {
          mint: fill.mint,
          entrySlot: fill.slot,
          entryPrice: fillPrice,
          peakPrice: Math.max(fillPrice, c ? c.lastPrice : fillPrice),
          lastActiveSlot: fill.slot,
        });
      }
    }
  }

  // 2. Update coin states from chain events
  const touchedMints: string[] = [];
  const touchedSet = new Set<string>();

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
        buys: 0,
        sells: 0,
        buySol: 0,
        sellSol: 0,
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
        c.buys += 1;
        c.buySol += solAmt;
      } else {
        c.sells += 1;
        c.sellSol += solAmt;
        if (c.creator && ev.user === c.creator) {
          c.creatorSold = true;
        }
      }
      c.realSol = BigInt(ev.real_sol_reserves);
      c.realTok = BigInt(ev.real_token_reserves);
      c.virtSol = BigInt(ev.virtual_sol_reserves);
      c.virtTok = BigInt(ev.virtual_token_reserves);
      c.lastPrice = calcPrice(c.virtSol, c.virtTok);
      if (c.lastPrice > c.maxPrice) c.maxPrice = c.lastPrice;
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
        lastActiveSlot: slot,
      };
      posMeta.set(mint, meta);
    }

    const curPrice = c.lastPrice;
    if (curPrice > meta.peakPrice) {
      meta.peakPrice = curPrice;
      meta.lastActiveSlot = slot;
    }

    const gainPct = meta.entryPrice > 0 ? (curPrice - meta.entryPrice) / meta.entryPrice : 0;
    const dropFromPeak = meta.peakPrice > 0 ? (meta.peakPrice - curPrice) / meta.peakPrice : 0;
    const heldSlots = slot - meta.entrySlot;
    const idleSlots = slot - c.lastTradeSlot;

    let shouldSell = false;
    if (c.creatorSold) {
      shouldSell = true;
    } else if (gainPct <= -CFG.stopLossPct) {
      shouldSell = true;
    } else if (meta.peakPrice >= meta.entryPrice * (1 + CFG.trailActivatePct) && dropFromPeak >= CFG.trailDropPct) {
      shouldSell = true;
    } else if (idleSlots >= CFG.staleSlots && gainPct < 0.08) {
      shouldSell = true;
    } else if (heldSlots >= CFG.maxHoldSlots) {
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

  // 5. Entry evaluation
  const equityGuardTriggered = peakEquity > 0n && Number(equity) < Number(peakEquity) * CFG.equityGuardRatio;
  if (!equityGuardTriggered) {
    let freeCash = cash > reservedCash ? cash - reservedCash : 0n;
    const openOrPending = new Set<string>([...heldMap.keys(), ...pendingBuyMints]);
    let availableSlots = caps.max_open_positions - openOrPending.size;

    for (const mint of touchedMints) {
      if (orders.length >= caps.max_orders_per_batch || availableSlots <= 0) break;
      const c = coins.get(mint);
      if (!c || c.complete || c.entered || openOrPending.has(mint)) continue;

      const ageSlots = slot - c.createSlot;
      if (ageSlots > CFG.maxAgeSlots) continue;
      if (c.realSol < CFG.minRealSol || c.realSol > CFG.maxRealSol) continue;
      if (c.creatorSold) continue;
      if (c.sells > CFG.maxSellsAtEntry) continue;

      const totalVol = c.buySol + c.sellSol;
      const buyShare = totalVol > 0 ? c.buySol / totalVol : 0;
      const avgBuy = c.buys > 0 ? c.buySol / c.buys : 0;
      if (buyShare < CFG.minBuyVolShare || avgBuy < CFG.minAvgBuySol) continue;

      // Require near high (not already dumping)
      if (c.maxPrice > 0 && c.lastPrice < c.maxPrice * 0.92) continue;

      const maxCap = (c.realSol * BigInt(caps.max_order_bps_of_real_reserve) * BigInt(CFG.reserveSafetyBps)) / (BPS_DENOM * 100n);
      let orderAmt = maxCap < CFG.maxOrderLamports ? maxCap : CFG.maxOrderLamports;
      if (orderAmt < CFG.minOrderLamports) continue;
      if (freeCash < orderAmt + txFee * 2n) continue;

      const cid = nextClientId('b');
      orders.push({
        side: 'buy',
        client_id: cid,
        mint,
        quote_lamports: orderAmt.toString(),
        max_slippage_bps: CFG.buySlippageBps,
      });
      c.entered = true;
      const reserve = orderAmt + txFee;
      pending.set(cid, { clientId: cid, mint, side: 'buy', reservedCash: reserve });
      freeCash -= reserve;
      availableSlots -= 1;
      openOrPending.add(mint);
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
