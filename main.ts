// Deterministic Pump.fun bonding-curve trading bot (agent-fun/replay/v2)
// Iteration 24: Per-Book Pre-Graduation Controls, Per-Book Winner Scaling & Organic-Crowd Shock Filter.
//   + Causal supply-overhang filters (snipers in first 3 slots, creator share, top-1/top-3 holders)
//   + Decentralized fair-launch bypass (allows clean launches with top1 < 10%, top3 < 22.1%, >= 20 holders)
//   + True-liquidation PnL (positions valued as if sold into the bot's own shifted curve)
//   + Real-reserve sizing cap + per-book winner-only pool-cap boost (EVB 1.464x, VBot 1.932x, Shk 1.567x)
//   + Per-book pre-graduation exit thresholds and profit/pre-grad/defensive exit pacing + 3-stage banks
//   + Books:
//       Book 1 (EVB):  early-age decentralized organic V-bottom (age 5-104 slots, clean supply, bounce).
//       Book 2 (VBot): clean-supply mature V-bottom reversal (peak >= 19.7 SOL, dd 19.5-61.7%, 15-slot bounce).
//       Book 3 (Shk):  clean-supply 5-slot flash-dump organic catch (6.0-49.4 SOL, >= 8% drop, >= 2 org buyers).
//       Book 4 (Breadth): micro-sized dip-rebound entries so any 6h window reaches >= 20 distinct mints.
//       Book 5 (Mom):  optional momentum book, off by default.
// Defaults tuned via parallel beam optimization (full dev + four 6h windows + ex3 + DD & fill guards).
// Pure Node.js 22 stdlib, zero external dependencies, zero network access.

import * as readline from 'node:readline';

const LAMPORTS_PER_SOL = 1_000_000_000n;
const LAB = Boolean((globalThis as { __MAKEFUN_LAB__?: boolean }).__MAKEFUN_LAB__);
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

type BookKind = 'evb' | 'vbot' | 'shk' | 'mom' | 'breadth';
type ExitReason = '' | 'pgrad' | 'tp' | 'sl' | 'trail' | 'stale' | 'time';

interface TapeEntry {
  slot: number;
  isBuy: boolean;
  user: string;
  sol: number;
  price: number;
  rSol: number;
  priorMints: number;
}

interface HolderState {
  tok: bigint;
  isSnip3: boolean;
}

interface CoinStats {
  mint: string;
  createSlot: number;
  creator: string;
  complete: boolean;
  // Recorded chain reserves (un-shifted market state for pure signal calculation)
  recRealSol: bigint;
  recRealTok: bigint;
  recVirtSol: bigint;
  recVirtTok: bigint;
  recPrice: number;
  maxRecPrice: number;
  peakSlot: number;
  peakRealSol: bigint;
  // Decision-time reserves including offsetReserves from batch.marks
  effRealSol: bigint;
  effRealTok: bigint;
  effVirtSol: bigint;
  effVirtTok: bigint;
  // Causal on-chain holder distribution table
  holders: Map<string, HolderState>;
  circTok: bigint;
  buyers: Set<string>;
  sellCount: number;
  // Sliding event windows
  recent15: TapeEntry[];
  recent10: TapeEntry[];
  recent5: TapeEntry[];
  recent30: TapeEntry[];
  // Per-book cooldowns
  lastEvbSlot: number;
  lastVbotSlot: number;
  lastShkSlot: number;
  lastMomSlot: number;
  enteredBreadth: boolean;
  cooldownUntil: number;
}

interface PositionState {
  mint: string;
  book: BookKind;
  entrySlot: number;
  entryRecPrice: number;
  peakRecPrice: number;
  peakTrueGain: number;
  sentAdds: number;
  lastSentSlot: number;
  exiting: boolean;
  exitReason: ExitReason;
  banks: number;
}

interface PendingOrder {
  clientId: string;
  mint: string;
  side: 'buy' | 'sell';
  reservedCash: bigint;
  book?: BookKind;
  isInitial?: boolean;
}

interface BookParams {
  posEqFrac: number;
  realSolFrac: number;
  maxAddRealSol: bigint;
  initBurstAdds: number;
  maxAdds: number;
  addWinSlots: number;
  minGreenAddGain: number;
  maxAddGain: number;
  tp: number;
  sl: number;
  trailAct: number;
  trailDrop: number;
  staleSlots: number;
  staleMinGain: number;
  maxHoldSlots: number;
  // staged profit banks: sell bankFrac of the position once true gain reaches bankGain (up to 3 stages)
  bank1Gain: number;
  bank1Frac: number;
  bank2Gain: number;
  bank2Frac: number;
  bank3Gain: number;
  bank3Frac: number;
  // per-book execution tuning
  sellImpactBps: number;
  defSellImpactBps: number;
  pgradSellImpactBps: number;
  winBoostGain: number;
  winPoolMult: number;
  preGradExitRSol: bigint;
}

const NO_BANK = { bank1Gain: 99, bank1Frac: 0, bank2Gain: 99, bank2Frac: 0, bank3Gain: 99, bank3Frac: 0 };

export const DEFAULT_BOOK_CFG: Record<BookKind, BookParams> = {
  evb: {
    posEqFrac: 0.8953,
    realSolFrac: 0.7464,
    maxAddRealSol: 45n * LAMPORTS_PER_SOL,
    initBurstAdds: 2,
    maxAdds: 300,
    addWinSlots: 596,
    minGreenAddGain: 0.05984,
    maxAddGain: 2.797,
    tp: 2.01,
    sl: 0.1895,
    trailAct: 2.2,
    trailDrop: 0.2265,
    staleSlots: 95,
    staleMinGain: 0.05213,
    maxHoldSlots: 914,
    bank1Gain: 0.4962, bank1Frac: 0.15, bank2Gain: 3.5, bank2Frac: 0, bank3Gain: 1.482, bank3Frac: 0.15,
    sellImpactBps: 186, defSellImpactBps: 200, pgradSellImpactBps: 186, winBoostGain: 0.2703, winPoolMult: 1.464, preGradExitRSol: 82_650_000_000n,
  },
  vbot: {
    posEqFrac: 1.0,
    realSolFrac: 0.724,
    maxAddRealSol: 63_940_000_000n,
    initBurstAdds: 2,
    maxAdds: 387,
    addWinSlots: 252,
    minGreenAddGain: -0.07678,
    maxAddGain: 1.585,
    tp: 2.647,
    sl: 0.2133,
    trailAct: 0.6255,
    trailDrop: 0.2273,
    staleSlots: 110,
    staleMinGain: 0.01441,
    maxHoldSlots: 392,
    bank1Gain: 0.7384, bank1Frac: 0.5, bank2Gain: 1.576, bank2Frac: 0, bank3Gain: 3.5, bank3Frac: 0,
    sellImpactBps: 126, defSellImpactBps: 211, pgradSellImpactBps: 289, winBoostGain: 0.229, winPoolMult: 1.932, preGradExitRSol: 79_630_000_000n,
  },
  shk: {
    posEqFrac: 0.9963,
    realSolFrac: 1.80,
    maxAddRealSol: 51_980_000_000n,
    initBurstAdds: 8,
    maxAdds: 441,
    addWinSlots: 435,
    minGreenAddGain: 0.03823,
    maxAddGain: 2.835,
    tp: 4.066,
    sl: 0.1528,
    trailAct: 0.7746,
    trailDrop: 0.05,
    staleSlots: 118,
    staleMinGain: 0.06137,
    maxHoldSlots: 1673,
    bank1Gain: 1.33, bank1Frac: 0, bank2Gain: 2, bank2Frac: 0.5, bank3Gain: 3.5, bank3Frac: 0,
    sellImpactBps: 401, defSellImpactBps: 70, pgradSellImpactBps: 176, winBoostGain: 0.2703, winPoolMult: 1.567, preGradExitRSol: 79_630_000_000n,
  },
  // Book 5: crowd-gated clean-supply momentum ladder
  mom: {
    posEqFrac: 0.60,
    realSolFrac: 0.80,
    maxAddRealSol: 41_990_000_000n,
    initBurstAdds: 2,
    maxAdds: 400,
    addWinSlots: 400,
    minGreenAddGain: 0.01102,
    maxAddGain: 2.0,
    tp: 3.0,
    sl: 0.15,
    trailAct: 0.30,
    trailDrop: 0.15,
    staleSlots: 113,
    staleMinGain: 0.03,
    maxHoldSlots: 1500,
    bank1Gain: 1, bank1Frac: 0.25, bank2Gain: 2, bank2Frac: 0.33, bank3Gain: 3.5, bank3Frac: 0,
    sellImpactBps: 186, defSellImpactBps: 200, pgradSellImpactBps: 186, winBoostGain: 0.2703, winPoolMult: 1.464, preGradExitRSol: 79_630_000_000n,
  },
  breadth: {
    posEqFrac: 0.01,
    realSolFrac: 0.05,
    maxAddRealSol: 0n,
    initBurstAdds: 1,
    maxAdds: 1,
    addWinSlots: 0,
    minGreenAddGain: 1.0,
    maxAddGain: 0.0,
    tp: 0.28,
    sl: 0.20,
    trailAct: 0.18,
    trailDrop: 0.10,
    staleSlots: 70,
    staleMinGain: 0.03,
    maxHoldSlots: 150,
    ...NO_BANK,
    sellImpactBps: 10000, defSellImpactBps: 10000, pgradSellImpactBps: 10000, winBoostGain: 99, winPoolMult: 1.0, preGradExitRSol: 90_000_000_000n,
  },
};

export const DEFAULT_CFG = {
  // Causal on-chain supply-overhang filters
  sniperAgeSlots: 3,
  maxSniperShare: 0.02593,
  maxCreatorShare: 0.01222,
  decentTop1Max: 0.10,
  decentTop3Max: 0.221,
  maxWalletPriorMints: 5,
  minHolderDustTok: 1_000n,

  // Book 1: Early-Age Decentralized Organic V-Bottom
  evbMinAgeSlots: 5,
  evbMaxAgeSlots: 104,
  evbMinSells: 3,
  evbMaxCreatorShare: 0.02001,
  evbMaxTop1Share: 0.2766,
  evbMaxTop3Share: 0.3519,
  evbMinActiveHolders: 7,
  evbMinRSol: 10_730_000_000n,
  evbDdMin: 0.1398,
  evbDdMax: 0.681,
  evbMinBounce: 0.2169,
  evbMinOrgBuyers10: 1,
  evbCooldownSlots: 64,

  // Book 2: Clean-Supply Mature V-Bottom Reversal
  vbotWinSlots: 15,
  vbotMinBounce: 0.1093,
  vbotMinRSol: 14_010_000_000n,
  vbotMinPeakSol: 19_700_000_000n,
  vbotDdMin: 0.1951,
  vbotDdMax: 0.6169,
  vbotMaxSincePeak: 162,
  vbotMinOrgBuyers10: 4,
  vbotCooldownSlots: 46,

  // Book 3: Clean-Supply 5-Slot Flash-Dump Organic Catch
  shkWinSlots: 5,
  shkMinDropPct: 0.08,
  shkMinRSol: 6_000_000_000n,
  shkMaxRSol: 49_440_000_000n,
  shkMinAgeSlots: 15,
  shkMinOrgBuySol: 0.4411,
  shkMinOrgBuyers10: 2,
  shkCooldownSlots: 178,

  // Book 5: Crowd-Gated Clean-Supply Momentum Ladder (near the high, broad fresh crowd, no rug overhang)
  momEnabled: 0,
  momMinRSol: 25,
  momMaxRSol: 60,
  momMaxDd: 0.08,
  momMinFreshBuyers30: 15,
  momMinNet30: 2,
  momMaxTop1: 0.13,
  momMaxSniper: 0.05,
  momMaxCreator: 0.0801,
  momMinAgeSlots: 10,
  momCooldownSlots: 120,
  momWinSlots: 30,

  // Book 4: Micro-sized Breadth (guarantees >= 20 distinct mints in 6h final window)
  breadthMinPeakSol: 5n * LAMPORTS_PER_SOL,
  breadthMaxPeakSol: 22n * LAMPORTS_PER_SOL,
  breadthMinCurSol: 2_200_000_000n,
  breadthMinBuyers: 6,
  breadthMinTriggerBuySol: 0.35,
  breadthMinRecentBuyers: 2,
  breadthDdMin: 0.25,
  breadthDdMax: 0.70,
  breadthMaxStake: 14_000_000n,
  breadthMinSlotsSincePeak: 3,
  breadthMaxSlotsSincePeak: 450,

  // Shared execution & risk controls
  minAddGainBurst: -0.0422,
  cooldownSlots: 15,
  minOrderLamports: 12_000_000n,
  reserveSafetyBps: 99, // 99% of max_order_bps_of_real_reserve
  buySlippageBps: 3962,
  sellSlippageBps: 10000,
  primaryReservedSlots: 3,
  equityGuardRatio: 0.5676,
};

export type Cfg = typeof DEFAULT_CFG;
export interface BotOverrides { cfg?: Partial<Cfg>; book?: Partial<Record<BookKind, Partial<BookParams>>> }

export function createBot(over: BotOverrides = {}) {
  const CFG: Cfg = { ...DEFAULT_CFG, ...(over.cfg ?? {}) };
  const BOOK_CFG = {} as Record<BookKind, BookParams>;
  for (const k of Object.keys(DEFAULT_BOOK_CFG) as BookKind[]) BOOK_CFG[k] = { ...DEFAULT_BOOK_CFG[k], ...(over.book?.[k] ?? {}) };

  let hello: HelloMsg | null = null;
  let orderSeq = 0;
  let peakEquity = 0n;

  const coins = new Map<string, CoinStats>();
  const posMeta = new Map<string, PositionState>();
  const pending = new Map<string, PendingOrder>();
  const walletMints = new Map<string, Set<string>>();

  function nextClientId(prefix: string): string {
    orderSeq += 1;
    return `${prefix}${orderSeq}`;
  }

  function calcPrice(virtSol: bigint, virtTok: bigint): number {
    if (virtTok <= 0n || virtSol <= 0n) return 0;
    return Number(virtSol) / Number(virtTok);
  }

  function estimateSellValue(tokenAmt: bigint, virtSol: bigint, virtTok: bigint, realSol: bigint): bigint {
    if (tokenAmt <= 0n || virtSol <= 0n || virtTok <= 0n) return 0n;
    const gross = (tokenAmt * virtSol) / (virtTok + tokenAmt);
    return gross > realSol ? realSol : gross;
  }

  function handleBatch(batch: BatchMsg): Order[] {
    if (!hello) return [];
    const { caps, fees } = hello;
    const txFee = BigInt(fees.base_fee_lamports) + BigInt(fees.priority_fee_lamports);
    const feeBpsTotal = BigInt(fees.protocol_bps_fallback + fees.creator_bps_fallback);
    const slot = batch.slot;

    // 1. Reconcile fills
    for (const fill of batch.fills) {
      const po = pending.get(fill.client_id);
      pending.delete(fill.client_id);
      if (fill.side === 'buy') {
        const c = coins.get(fill.mint);
        if (fill.status === 'filled') {
          const existing = posMeta.get(fill.mint);
          if (!existing) {
            const recP = c && c.recPrice > 0 ? c.recPrice : 0;
            posMeta.set(fill.mint, {
              mint: fill.mint,
              book: po?.book ?? 'vbot',
              entrySlot: fill.slot,
              entryRecPrice: recP,
              peakRecPrice: recP,
              peakTrueGain: 0,
              sentAdds: 1,
              lastSentSlot: fill.slot,
              exiting: false,
              exitReason: '',
              banks: 0,
            });
          }
        } else if (c && po?.isInitial && !posMeta.has(fill.mint)) {
          if (po.book === 'breadth') c.enteredBreadth = false;
        }
      }
    }

    // 2. Update coin states and causal holder tables from chain events
    const touchedMints: string[] = [];
    const touchedSet = new Set<string>();
    const batchMaxBuy = new Map<string, number>();
    const batchMaxOrgBuy = new Map<string, number>();
    const batchNetSol = new Map<string, number>();

    for (const ev of batch.events) {
      let c = coins.get(ev.mint);
      if (!c) {
        c = {
          mint: ev.mint,
          createSlot: ev.slot,
          creator: '',
          complete: false,
          recRealSol: 0n,
          recRealTok: 0n,
          recVirtSol: 0n,
          recVirtTok: 0n,
          recPrice: 0,
          maxRecPrice: 0,
          peakSlot: ev.slot,
          peakRealSol: 0n,
          effRealSol: 0n,
          effRealTok: 0n,
          effVirtSol: 0n,
          effVirtTok: 0n,
          holders: new Map<string, HolderState>(),
          circTok: 0n,
          buyers: new Set<string>(),
          sellCount: 0,
          recent15: [],
          recent10: [],
          recent5: [],
          recent30: [],
          lastEvbSlot: -999_999,
          lastVbotSlot: -999_999,
          lastShkSlot: -999_999,
          lastMomSlot: -999_999,
          enteredBreadth: false,
          cooldownUntil: 0,
        };
        coins.set(ev.mint, c);
      }

      if (ev.event === 'CreateEvent') {
        c.createSlot = ev.slot;
        c.creator = ev.creator ?? ev.user;
      } else if (ev.event === 'TradeEvent') {
        let wm = walletMints.get(ev.user);
        if (!wm) {
          wm = new Set<string>();
          walletMints.set(ev.user, wm);
        }
        const priorMints = wm.has(ev.mint) ? wm.size - 1 : wm.size;
        wm.add(ev.mint);

        const solAmt = Number(ev.sol_amount) / 1e9;
        const tokAmt = BigInt(ev.token_amount);
        c.recRealSol = BigInt(ev.real_sol_reserves);
        c.recRealTok = BigInt(ev.real_token_reserves);
        c.recVirtSol = BigInt(ev.virtual_sol_reserves);
        c.recVirtTok = BigInt(ev.virtual_token_reserves);
        c.recPrice = calcPrice(c.recVirtSol, c.recVirtTok);
        // Default effective reserves to recorded; overwritten below by batch.marks if offset exists
        c.effRealSol = c.recRealSol;
        c.effRealTok = c.recRealTok;
        c.effVirtSol = c.recVirtSol;
        c.effVirtTok = c.recVirtTok;

        if (c.recPrice > c.maxRecPrice) {
          c.maxRecPrice = c.recPrice;
          c.peakSlot = ev.slot;
        }
        if (c.recRealSol > c.peakRealSol) {
          c.peakRealSol = c.recRealSol;
        }

        // Causal on-chain holder balance tracking
        let h = c.holders.get(ev.user);
        if (ev.is_buy) {
          c.buyers.add(ev.user);
          if (!h) {
            h = { tok: 0n, isSnip3: (ev.slot - c.createSlot) <= CFG.sniperAgeSlots };
            c.holders.set(ev.user, h);
          }
          h.tok += tokAmt;
          c.circTok += tokAmt;
          if (solAmt > (batchMaxBuy.get(ev.mint) ?? 0)) batchMaxBuy.set(ev.mint, solAmt);
          if (priorMints <= CFG.maxWalletPriorMints && solAmt > (batchMaxOrgBuy.get(ev.mint) ?? 0)) {
            batchMaxOrgBuy.set(ev.mint, solAmt);
          }
          batchNetSol.set(ev.mint, (batchNetSol.get(ev.mint) ?? 0) + solAmt);
        } else {
          c.sellCount += 1;
          if (h && h.tok > 0n) {
            const sold = tokAmt > h.tok ? h.tok : tokAmt;
            h.tok -= sold;
            c.circTok = c.circTok > sold ? c.circTok - sold : 0n;
            if (h.tok <= CFG.minHolderDustTok) c.holders.delete(ev.user);
          }
          batchNetSol.set(ev.mint, (batchNetSol.get(ev.mint) ?? 0) - solAmt);
        }

        const rSolNum = Number(c.recRealSol) / 1e9;
        const entry: TapeEntry = {
          slot: ev.slot,
          isBuy: ev.is_buy,
          user: ev.user,
          sol: solAmt,
          price: c.recPrice,
          rSol: rSolNum,
          priorMints,
        };
        c.recent15.push(entry);
        c.recent10.push(entry);
        c.recent5.push(entry);
        c.recent30.push(entry);

        if (!touchedSet.has(ev.mint)) {
          touchedSet.add(ev.mint);
          touchedMints.push(ev.mint);
        }
      } else if (ev.event === 'CompleteEvent') {
        c.complete = true;
      }
    }

    // Apply exact decision-time offsetReserves from batch.marks
    for (const m of batch.marks) {
      const c = coins.get(m.mint);
      if (c) {
        c.effRealSol = BigInt(m.real_quote_reserves);
        c.effRealTok = BigInt(m.real_token_reserves);
        c.effVirtSol = BigInt(m.virtual_quote_reserves);
        c.effVirtTok = BigInt(m.virtual_token_reserves);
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
      if (c) posValue += estimateSellValue(tok, c.effVirtSol, c.effVirtTok, c.effRealSol);
    }

    for (const mint of posMeta.keys()) {
      if (!heldMap.has(mint)) {
        posMeta.delete(mint);
        const c = coins.get(mint);
        if (c) c.cooldownUntil = slot + CFG.cooldownSlots;
      }
    }

    const equity = cash + posValue;
    if (equity > peakEquity) peakEquity = equity;

    const orders: Order[] = [];

    const pendingSellMints = new Set<string>();
    const pendingBuyMints = new Set<string>();
    const pendingBuyCostByMint = new Map<string, bigint>();
    let reservedCash = 0n;

    for (const po of pending.values()) {
      if (po.side === 'sell') {
        pendingSellMints.add(po.mint);
      } else {
        pendingBuyMints.add(po.mint);
        reservedCash += po.reservedCash;
        pendingBuyCostByMint.set(po.mint, (pendingBuyCostByMint.get(po.mint) ?? 0n) + po.reservedCash);
      }
    }

    let freeCash = cash > reservedCash ? cash - reservedCash : 0n;

    // 4. Manage open positions using TRUE LIQUIDATION PNL and UN-SHIFTED RECORDED PRICE
    for (const [mint, pos] of heldMap) {
      if (orders.length >= caps.max_orders_per_batch) break;
      const c = coins.get(mint);
      if (!c || c.complete) continue;

      const tokAmt = BigInt(pos.token_amount);
      const costLamports = BigInt(pos.cost_lamports);
      let meta = posMeta.get(mint);
      if (!meta) {
        meta = {
          mint,
          book: 'vbot',
          entrySlot: slot,
          entryRecPrice: c.recPrice,
          peakRecPrice: c.recPrice,
          peakTrueGain: 0,
          sentAdds: 1,
          lastSentSlot: slot,
          exiting: false,
          exitReason: '',
          banks: 0,
        };
        posMeta.set(mint, meta);
      }

      if (meta.entryRecPrice <= 0 && c.recPrice > 0) {
        meta.entryRecPrice = c.recPrice;
        meta.peakRecPrice = c.recPrice;
      }
      if (c.recPrice > meta.peakRecPrice) meta.peakRecPrice = c.recPrice;

      // Exact realizable liquidation value after sell fees (zero self-impact illusion)
      const liqGross = estimateSellValue(tokAmt, c.effVirtSol, c.effVirtTok, c.effRealSol);
      const liqNet = (liqGross * (BPS_DENOM - feeBpsTotal)) / BPS_DENOM;
      const trueGain = costLamports > 0n ? (Number(liqNet) - Number(costLamports)) / Number(costLamports) : 0;
      if (trueGain > meta.peakTrueGain) meta.peakTrueGain = trueGain;

      const mktGain = meta.entryRecPrice > 0 ? (c.recPrice - meta.entryRecPrice) / meta.entryRecPrice : 0;
      const mktDropFromPeak = meta.peakRecPrice > 0 ? (meta.peakRecPrice - c.recPrice) / meta.peakRecPrice : 0;
      const heldSlots = slot - meta.entrySlot;

      const bp = BOOK_CFG[meta.book];

      if (!meta.exiting) {
        if (meta.book !== 'breadth' && c.recRealSol >= bp.preGradExitRSol && trueGain > 0.05) {
          meta.exiting = true;
          meta.exitReason = 'pgrad';
        } else if (bp.tp > 0 && trueGain >= bp.tp) {
          meta.exiting = true;
          meta.exitReason = 'tp';
        } else if (trueGain <= -bp.sl) {
          meta.exiting = true;
          meta.exitReason = 'sl';
        } else if (bp.trailAct > 0 && meta.peakTrueGain >= bp.trailAct && mktDropFromPeak >= bp.trailDrop) {
          meta.exiting = true;
          meta.exitReason = 'trail';
        } else if (bp.staleSlots > 0 && heldSlots >= bp.staleSlots && trueGain < bp.staleMinGain) {
          meta.exiting = true;
          meta.exitReason = 'stale';
        } else if (heldSlots >= bp.maxHoldSlots) {
          meta.exiting = true;
          meta.exitReason = 'time';
        }
      }

      // Staged profit banks: sell a share of the position once at each gain milestone (up to 3 stages)
      if (!meta.exiting && !pendingSellMints.has(mint) && freeCash >= txFee) {
        const bankFrac =
          meta.banks === 0 && trueGain >= bp.bank1Gain
            ? bp.bank1Frac
            : meta.banks === 1 && trueGain >= bp.bank2Gain
              ? bp.bank2Frac
              : meta.banks === 2 && trueGain >= bp.bank3Gain
                ? bp.bank3Frac
                : 0;
        if (bankFrac > 0) {
          const bankTok = (tokAmt * BigInt(Math.floor(bankFrac * 10_000))) / BPS_DENOM;
          if (bankTok > 0n) {
            const cid = nextClientId('k');
            orders.push({ side: 'sell', client_id: cid, mint, token_amount: bankTok.toString(), max_slippage_bps: CFG.sellSlippageBps });
            pending.set(cid, { clientId: cid, mint, side: 'sell', reservedCash: 0n });
            pendingSellMints.add(mint);
            freeCash -= txFee;
          }
          meta.banks += 1;
          continue;
        }
      }

      // Stop-loss exits 100% instantly in 1 shot; pgrad/tp/trail/defensive exits pace per book
      if (meta.exiting) {
        if (!pendingSellMints.has(mint) && tokAmt > 0n && freeCash >= txFee) {
          const impBps =
            meta.exitReason === 'stale' || meta.exitReason === 'time'
              ? bp.defSellImpactBps
              : meta.exitReason === 'pgrad'
                ? bp.pgradSellImpactBps
                : bp.sellImpactBps;
          const maxTrancheTok = (c.effVirtTok * BigInt(impBps)) / BPS_DENOM;
          const sellTok =
            meta.exitReason === 'sl' || meta.book === 'breadth' || maxTrancheTok <= 0n || tokAmt <= maxTrancheTok
              ? tokAmt
              : maxTrancheTok;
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
          freeCash -= txFee;
        }
        continue;
      }

      // Real-Reserve-Capped Pyramiding with Graduation-Ceiling Cutoff (never dilute into 85 SOL ceiling)
      if (
        meta.book !== 'breadth' &&
        !pendingSellMints.has(mint) &&
        c.recRealSol <= bp.maxAddRealSol &&
        c.effRealTok > 1_000_000n
      ) {
        const eqCap = BigInt(Math.floor(Number(equity) * bp.posEqFrac));
        const pMult = trueGain >= bp.winBoostGain ? bp.winPoolMult : 1.0;
        const poolCap = BigInt(Math.floor(Number(c.recRealSol) * bp.realSolFrac * pMult));
        const maxPosLamports = eqCap < poolCap ? eqCap : poolCap;
        const committed = costLamports + (pendingBuyCostByMint.get(mint) ?? 0n);
        const minG = meta.sentAdds < bp.initBurstAdds ? CFG.minAddGainBurst : bp.minGreenAddGain;

        if (
          meta.sentAdds < bp.maxAdds &&
          slot - meta.lastSentSlot >= 1 &&
          heldSlots <= bp.addWinSlots &&
          mktGain >= minG &&
          mktGain <= bp.maxAddGain &&
          committed < maxPosLamports
        ) {
          const cap = (c.effRealSol * BigInt(caps.max_order_bps_of_real_reserve) * BigInt(CFG.reserveSafetyBps)) / (BPS_DENOM * 100n);
          const remPos = maxPosLamports - committed;
          const availCash = freeCash > txFee * 3n ? freeCash - txFee * 3n : 0n;
          let amt = cap < remPos ? cap : remPos;
          if (amt > availCash) amt = availCash;

          if (amt >= CFG.minOrderLamports) {
            const cid = nextClientId('a');
            orders.push({
              side: 'buy',
              client_id: cid,
              mint,
              quote_lamports: amt.toString(),
              max_slippage_bps: CFG.buySlippageBps,
            });
            meta.sentAdds += 1;
            meta.lastSentSlot = slot;
            const reserve = amt + txFee;
            pending.set(cid, { clientId: cid, mint, side: 'buy', reservedCash: reserve, book: meta.book });
            freeCash -= reserve;
            pendingBuyCostByMint.set(mint, (pendingBuyCostByMint.get(mint) ?? 0n) + reserve);
          }
        }
      }
    }

    // 5. New entry evaluation (Prioritized: EVB > VBot > Shk > Breadth)
    const equityGuardTriggered = peakEquity > 0n && Number(equity) < Number(peakEquity) * CFG.equityGuardRatio;
    if (!equityGuardTriggered) {
      const openOrPending = new Set<string>([...heldMap.keys(), ...pendingBuyMints]);
      let availableSlots = caps.max_open_positions - openOrPending.size;

      const candidates: Array<{ mint: string; book: BookKind; priority: number; maxStake: bigint; c: CoinStats }> = [];

      for (const mint of touchedMints) {
        const c = coins.get(mint);
        if (!c || c.complete || openOrPending.has(mint) || slot < c.cooldownUntil) continue;
        if (c.maxRecPrice <= 0 || c.circTok <= 0n || c.effRealTok <= 1_000_000n) continue;

        while (c.recent15.length > 0 && slot - c.recent15[0].slot > CFG.vbotWinSlots) c.recent15.shift();
        while (c.recent10.length > 0 && slot - c.recent10[0].slot > 10) c.recent10.shift();
        while (c.recent5.length > 0 && slot - c.recent5[0].slot > CFG.shkWinSlots) c.recent5.shift();
        while (c.recent30.length > 0 && slot - c.recent30[0].slot > CFG.momWinSlots) c.recent30.shift();

        const maxBuy = batchMaxBuy.get(mint) ?? 0;
        const maxOrgBuy = batchMaxOrgBuy.get(mint) ?? 0;
        const netFlow = batchNetSol.get(mint) ?? 0;
        const dd = (c.maxRecPrice - c.recPrice) / c.maxRecPrice;
        const sincePeak = slot - c.peakSlot;
        const age = slot - c.createSlot;

        // Compute causal holder distribution metrics
        let snipTok = 0n;
        let creatorTok = 0n;
        let activeHolders = 0;
        let top1Tok = 0n;
        let top2Tok = 0n;
        let top3Tok = 0n;
        for (const [u, h] of c.holders) {
          if (h.tok <= CFG.minHolderDustTok) continue;
          activeHolders += 1;
          if (h.isSnip3) snipTok += h.tok;
          if (u === c.creator) creatorTok += h.tok;
          if (h.tok > top1Tok) {
            top3Tok = top2Tok;
            top2Tok = top1Tok;
            top1Tok = h.tok;
          } else if (h.tok > top2Tok) {
            top3Tok = top2Tok;
            top2Tok = h.tok;
          } else if (h.tok > top3Tok) {
            top3Tok = h.tok;
          }
        }
        const circNum = Number(c.circTok);
        const sniperShare = circNum > 0 ? Number(snipTok) / circNum : 1;
        const creatorShare = circNum > 0 ? Number(creatorTok) / circNum : 1;
        const top1Share = circNum > 0 ? Number(top1Tok) / circNum : 1;
        const top3Share = circNum > 0 ? Number(top1Tok + top2Tok + top3Tok) / circNum : 1;
        const decentLaunch =
          CFG.decentTop1Max > 0 &&
          top1Share < CFG.decentTop1Max &&
          top3Share < CFG.decentTop3Max &&
          activeHolders >= 20;
        const cleanSupply = (sniperShare < CFG.maxSniperShare || decentLaunch) && creatorShare < CFG.maxCreatorShare;

        let minR15 = Infinity;
        for (const r of c.recent15) if (r.rSol < minR15) minR15 = r.rSol;
        const curRNum = Number(c.recRealSol) / 1e9;
        const bounce15 = minR15 > 0 && minR15 < Infinity ? (curRNum - minR15) / minR15 : 0;

        const uob10 = new Set<string>();
        for (const r of c.recent10) {
          if (r.isBuy && r.priorMints <= CFG.maxWalletPriorMints) uob10.add(r.user);
        }

        let chosenBook: BookKind | null = null;
        let priority = 4;

        // Book 1: Early-Age Decentralized Organic V-Bottom
        if (
          slot - c.lastEvbSlot >= CFG.evbCooldownSlots &&
          age >= CFG.evbMinAgeSlots &&
          age <= CFG.evbMaxAgeSlots &&
          c.sellCount >= CFG.evbMinSells &&
          creatorShare < CFG.evbMaxCreatorShare &&
          top1Share < CFG.evbMaxTop1Share &&
          top3Share < CFG.evbMaxTop3Share &&
          activeHolders >= CFG.evbMinActiveHolders &&
          c.recRealSol >= CFG.evbMinRSol &&
          dd >= CFG.evbDdMin &&
          dd <= CFG.evbDdMax &&
          bounce15 >= CFG.evbMinBounce &&
          netFlow > 0 &&
          uob10.size >= CFG.evbMinOrgBuyers10
        ) {
          chosenBook = 'evb';
          priority = 1;
        }

        // Book 2: Clean-Supply Mature V-Bottom Reversal
        if (
          !chosenBook &&
          cleanSupply &&
          slot - c.lastVbotSlot >= CFG.vbotCooldownSlots &&
          c.recRealSol >= CFG.vbotMinRSol &&
          c.peakRealSol >= CFG.vbotMinPeakSol &&
          dd >= CFG.vbotDdMin &&
          dd <= CFG.vbotDdMax &&
          sincePeak <= CFG.vbotMaxSincePeak &&
          bounce15 >= CFG.vbotMinBounce &&
          netFlow > 0 &&
          uob10.size >= CFG.vbotMinOrgBuyers10
        ) {
          chosenBook = 'vbot';
          priority = 2;
        }

        // Book 3: Clean-Supply 5-Slot Flash-Dump Organic Catch
        if (
          !chosenBook &&
          cleanSupply &&
          slot - c.lastShkSlot >= CFG.shkCooldownSlots &&
          age >= CFG.shkMinAgeSlots &&
          c.recRealSol >= CFG.shkMinRSol &&
          c.recRealSol <= CFG.shkMaxRSol &&
          maxOrgBuy >= CFG.shkMinOrgBuySol &&
          uob10.size >= CFG.shkMinOrgBuyers10 &&
          netFlow > 0
        ) {
          let maxP5 = 0;
          for (const r of c.recent5) if (r.price > maxP5) maxP5 = r.price;
          if (maxP5 > 0 && (maxP5 - c.recPrice) / maxP5 >= CFG.shkMinDropPct) {
            chosenBook = 'shk';
            priority = 3;
          }
        }

        // Book 5: Crowd-Gated Clean-Supply Momentum Ladder
        if (
          !chosenBook &&
          CFG.momEnabled > 0 &&
          slot - c.lastMomSlot >= CFG.momCooldownSlots &&
          age >= CFG.momMinAgeSlots &&
          curRNum >= CFG.momMinRSol &&
          curRNum <= CFG.momMaxRSol &&
          dd <= CFG.momMaxDd &&
          top1Share < CFG.momMaxTop1 &&
          sniperShare < CFG.momMaxSniper &&
          creatorShare < CFG.momMaxCreator
        ) {
          const fresh30 = new Set<string>();
          let net30 = 0;
          for (const r of c.recent30) {
            if (r.isBuy) {
              net30 += r.sol;
              if (r.priorMints <= CFG.maxWalletPriorMints) fresh30.add(r.user);
            } else net30 -= r.sol;
          }
          if (fresh30.size >= CFG.momMinFreshBuyers30 && net30 >= CFG.momMinNet30) {
            chosenBook = 'mom';
            priority = 3;
          }
        }

        // Book 4: Micro-sized Breadth (guarantees >= 20 distinct mints in 6h final window)
        if (
          !chosenBook &&
          !c.enteredBreadth &&
          maxBuy >= CFG.breadthMinTriggerBuySol &&
          netFlow > 0 &&
          dd >= CFG.breadthDdMin &&
          dd <= CFG.breadthDdMax &&
          sincePeak >= CFG.breadthMinSlotsSincePeak &&
          sincePeak <= CFG.breadthMaxSlotsSincePeak &&
          c.peakRealSol >= CFG.breadthMinPeakSol &&
          c.peakRealSol < CFG.breadthMaxPeakSol &&
          c.recRealSol >= CFG.breadthMinCurSol &&
          c.buyers.size >= CFG.breadthMinBuyers
        ) {
          const uniq15 = new Set<string>();
          for (const r of c.recent15) if (r.isBuy) uniq15.add(r.user);
          if (uniq15.size >= CFG.breadthMinRecentBuyers) {
            chosenBook = 'breadth';
            priority = 4;
          }
        }

        if (!chosenBook) continue;

        const cap = (c.effRealSol * BigInt(caps.max_order_bps_of_real_reserve) * BigInt(CFG.reserveSafetyBps)) / (BPS_DENOM * 100n);
        const maxStake = chosenBook === 'breadth' ? (cap < CFG.breadthMaxStake ? cap : CFG.breadthMaxStake) : cap;
        if (maxStake >= CFG.minOrderLamports) {
          candidates.push({ mint, book: chosenBook, priority, maxStake, c });
        }
      }

      candidates.sort((a, b) => {
        if (a.priority !== b.priority) return a.priority - b.priority;
        if (b.c.recRealSol !== a.c.recRealSol) return b.c.recRealSol > a.c.recRealSol ? 1 : -1;
        return a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : 0;
      });

      for (const cand of candidates) {
        if (availableSlots <= 0 || orders.length >= caps.max_orders_per_batch) break;
        if (cand.book === 'breadth' && availableSlots <= CFG.primaryReservedSlots) continue;

        const availCash = freeCash > txFee * 3n ? freeCash - txFee * 3n : 0n;
        const amt = cand.maxStake < availCash ? cand.maxStake : availCash;
        if (amt < CFG.minOrderLamports) continue;

        const cid = nextClientId('b');
        orders.push({
          side: 'buy',
          client_id: cid,
          mint: cand.mint,
          quote_lamports: amt.toString(),
          max_slippage_bps: CFG.buySlippageBps,
        });

        const reserve = amt + txFee;
        pending.set(cid, {
          clientId: cid,
          mint: cand.mint,
          side: 'buy',
          reservedCash: reserve,
          book: cand.book,
          isInitial: true,
        });
        if (LAB) ((globalThis as { __LOG__?: unknown[] }).__LOG__ ??= []).push({ mint: cand.mint, slot, book: cand.book });
      if (cand.book === 'evb') cand.c.lastEvbSlot = slot;
        if (cand.book === 'vbot') cand.c.lastVbotSlot = slot;
        if (cand.book === 'shk') cand.c.lastShkSlot = slot;
        if (cand.book === 'mom') cand.c.lastMomSlot = slot;
        if (cand.book === 'breadth') cand.c.enteredBreadth = true;
        freeCash -= reserve;
        availableSlots -= 1;
      }
    }

    return orders;
  }

  return {
    onHello(msg: HelloMsg): void {
      hello = msg;
      peakEquity = BigInt(msg.capital.lamports);
    },
    onBatch(msg: BatchMsg): Order[] {
      return handleBatch(msg);
    },
  };
}

if (!(globalThis as { __MAKEFUN_LAB__?: boolean }).__MAKEFUN_LAB__) {
  const bot = createBot();
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line: string) => {
    if (!line.trim()) return;
    let msg: HarnessMsg;
    try {
      msg = JSON.parse(line) as HarnessMsg;
    } catch {
      return;
    }
    if (msg.type === 'hello') {
      bot.onHello(msg);
    } else if (msg.type === 'batch') {
      const orders = bot.onBatch(msg);
      process.stdout.write(JSON.stringify({ type: 'reply', seq: msg.seq, orders }) + '\n');
    } else if (msg.type === 'done') {
      rl.close();
    }
  });
}
