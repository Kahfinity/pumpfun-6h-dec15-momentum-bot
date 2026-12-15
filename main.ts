// Deterministic Pump.fun bonding-curve trading bot (agent-fun/replay/v2)
// Iteration 8: Scaled Confirmed Dip-Rebound with Hammer Adds, Partial Profit Banking,
// Paced Tranche Exits, and Micro Breadth for 6h guardrail safety.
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

type BookKind = 'climb' | 'dip' | 'breadth';

interface TapeEntry {
  slot: number;
  isBuy: boolean;
  user: string;
  sol: number;
  rSol: number;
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
  recentW: TapeEntry[];
  recent15: TapeEntry[];
  enteredBooks: Set<BookKind>;
  cooldownUntil: number;
}

interface PositionState {
  mint: string;
  book: BookKind;
  entrySlot: number;
  peakPrice: number;
  sentAdds: number;
  lastSentSlot: number;
  bankedStage: number;
  exiting: boolean;
  urgentExit: boolean;
}

interface PendingOrder {
  clientId: string;
  mint: string;
  side: 'buy' | 'sell';
  reservedCash: bigint;
  book?: BookKind;
  isInitial?: boolean;
}

// Strategy parameters (Iteration 8: Scaled Confirmed Dip-Rebound + Hammer Adds + Tranche Exits)
const CFG = {
  // Book 1 disabled (ClimbOnly had high drawdown in stress/grade-local)
  enableClimb: false,
  climbWinSlots: 45,
  climbMinRSol: 22n * LAMPORTS_PER_SOL,
  climbMaxRSol: 70n * LAMPORTS_PER_SOL,
  climbMinAgeSlots: 30,
  climbMinGainRSol: 18.0,
  climbMinUniqBuyers: 22,
  climbMaxAdds: 20,
  climbAddWinSlots: 45,
  climbMaxAddGain: 0.35,
  climbPosEqFrac: 0.40,
  climbTp: 0.90,
  climbSl: 0.22,
  climbTrailAct: 0.30,
  climbTrailDrop: 0.15,
  climbMaxHoldSlots: 350,

  // Book 2: Confirmed Deep Dip-Rebound (High-Liquidity pk22/r11 Asymmetric Green-Pyramid)
  dipMinPeakSol: 22n * LAMPORTS_PER_SOL,
  dipMinCurSol: 11n * LAMPORTS_PER_SOL,
  dipMinBuyers: 18,
  dipMinTriggerBuySol: 1.0,
  dipMinRecentBuyers: 2,
  dipDdMin: 0.30,
  dipDdMax: 0.60,
  dipInitBurstAdds: 4,
  dipMaxAdds: 45,
  dipAddWinSlots: 60,
  dipMinGreenAddGain: 0.03,
  dipMaxAddGain: 0.30,
  dipPosEqFrac: 0.80,
  dipTp: 0.85,
  dipSl: 0.24,
  dipTrailAct: 0.25,
  dipTrailDrop: 0.13,
  dipMaxHoldSlots: 260,

  // Book 3: Micro-sized mid-reserve dip-rebound (6h >=20 distinct mints guardrail safety)
  breadthMinPeakSol: 5n * LAMPORTS_PER_SOL,
  breadthMaxPeakSol: 22n * LAMPORTS_PER_SOL,
  breadthMinCurSol: 2_200_000_000n,
  breadthMinBuyers: 6,
  breadthMinTriggerBuySol: 0.35,
  breadthMinRecentBuyers: 2,
  breadthDdMin: 0.25,
  breadthDdMax: 0.70,
  breadthMaxStake: 14_000_000n,
  breadthTp: 0.28,
  breadthSl: 0.20,
  breadthTrailAct: 0.18,
  breadthTrailDrop: 0.10,
  breadthStaleSlots: 70,
  breadthMaxHoldSlots: 150,

  // Shared execution & risk controls
  recentWindowSlots: 15,
  minSlotsSincePeak: 3,
  maxSlotsSincePeak: 450,
  addSpacingSlots: 1,
  minAddGain: -0.05,
  staleSlots: 90,
  cooldownSlots: 30,

  // Partial profit banking ladder (lock gains early at +25% and +55%)
  bank1At: 0.25,
  bank1Frac: 0.35,
  bank2At: 0.55,
  bank2Frac: 0.30,

  // Paced tranche exit cap (fraction of virtual token reserves)
  sellImpactBps: 100, // 1.00% of virtual_token_reserves per tranche
  minOrderLamports: 12_000_000n,
  reserveSafetyBps: 98,
  buySlippageBps: 3000,
  sellSlippageBps: 10000,
  maxAddRealSol: 83n * LAMPORTS_PER_SOL,

  // Reserve 2 slots for primary Dip book so Breadth never blocks it
  primaryReservedSlots: 2,
  equityGuardRatio: 0.55,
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
        const existing = posMeta.get(fill.mint);
        if (!existing) {
          posMeta.set(fill.mint, {
            mint: fill.mint,
            book: po?.book ?? 'dip',
            entrySlot: fill.slot,
            peakPrice: Math.max(fillPrice, c ? c.lastPrice : fillPrice),
            sentAdds: 1,
            lastSentSlot: fill.slot,
            bankedStage: 0,
            exiting: false,
            urgentExit: false,
          });
        } else if (c && c.lastPrice > existing.peakPrice) {
          existing.peakPrice = c.lastPrice;
        }
      } else if (c && po?.isInitial && po.book && !posMeta.has(fill.mint)) {
        // Retry allowed if initial entry failed or was rejected
        c.enteredBooks.delete(po.book);
      }
    }
  }

  // 2. Update coin states from chain events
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
        recentW: [],
        recent15: [],
        enteredBooks: new Set<BookKind>(),
        cooldownUntil: 0,
      };
      coins.set(ev.mint, c);
    }

    if (ev.event === 'CreateEvent') {
      c.createSlot = ev.slot;
      c.creator = ev.creator ?? ev.user;
    } else if (ev.event === 'TradeEvent') {
      const solAmt = Number(ev.sol_amount) / 1e9;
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
      const rSolNum = Number(c.realSol) / 1e9;
      const entry: TapeEntry = { slot: ev.slot, isBuy: ev.is_buy, user: ev.user, sol: solAmt, rSol: rSolNum };
      c.recentW.push(entry);
      c.recent15.push(entry);

      if (ev.is_buy) {
        c.buyers.add(ev.user);
        const prevMax = batchMaxBuy.get(ev.mint) ?? 0;
        if (solAmt > prevMax) batchMaxBuy.set(ev.mint, solAmt);
        batchNetSol.set(ev.mint, (batchNetSol.get(ev.mint) ?? 0) + solAmt);
      } else {
        batchNetSol.set(ev.mint, (batchNetSol.get(ev.mint) ?? 0) - solAmt);
        if (c.creator && ev.user === c.creator) c.creatorSold = true;
      }

      if (!touchedSet.has(ev.mint)) {
        touchedSet.add(ev.mint);
        touchedMints.push(ev.mint);
      }
    } else if (ev.event === 'CompleteEvent') {
      c.complete = true;
    }
  }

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
    if (c) posValue += estimateSellValue(tok, c.virtSol, c.virtTok);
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

  // 4. Manage open positions: Exits, Partial Profit Banking, and True Hammer Adds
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
        book: 'dip',
        entrySlot: slot,
        peakPrice: c.lastPrice,
        sentAdds: 1,
        lastSentSlot: slot,
        bankedStage: 0,
        exiting: false,
        urgentExit: false,
      };
      posMeta.set(mint, meta);
    }

    const curPrice = c.lastPrice;
    if (curPrice > meta.peakPrice) meta.peakPrice = curPrice;

    const avgEntryPrice = tokAmt > 0n ? Number(costLamports) / Number(tokAmt) : curPrice;
    const gainPct = avgEntryPrice > 0 ? (curPrice - avgEntryPrice) / avgEntryPrice : 0;
    const peakGainPct = avgEntryPrice > 0 ? (meta.peakPrice - avgEntryPrice) / avgEntryPrice : 0;
    const dropFromPeak = meta.peakPrice > 0 ? (meta.peakPrice - curPrice) / meta.peakPrice : 0;
    const heldSlots = slot - meta.entrySlot;

    const isClimb = meta.book === 'climb';
    const isDip = meta.book === 'dip';
    const tp = isClimb ? CFG.climbTp : (isDip ? CFG.dipTp : CFG.breadthTp);
    const sl = isClimb ? CFG.climbSl : (isDip ? CFG.dipSl : CFG.breadthSl);
    const trailAct = isClimb ? CFG.climbTrailAct : (isDip ? CFG.dipTrailAct : CFG.breadthTrailAct);
    const trailDrop = isClimb ? CFG.climbTrailDrop : (isDip ? CFG.dipTrailDrop : CFG.breadthTrailDrop);
    const stale = isClimb || isDip ? CFG.staleSlots : CFG.breadthStaleSlots;
    const maxHold = isClimb ? CFG.climbMaxHoldSlots : (isDip ? CFG.dipMaxHoldSlots : CFG.breadthMaxHoldSlots);

    if (!meta.exiting) {
      if (gainPct <= -sl) {
        meta.exiting = true;
        meta.urgentExit = true;
      } else if (tp > 0 && gainPct >= tp) {
        meta.exiting = true;
      } else if (peakGainPct >= trailAct && dropFromPeak >= trailDrop) {
        meta.exiting = true;
        meta.urgentExit = true;
      } else if (heldSlots >= stale && gainPct < 0.04) {
        meta.exiting = true;
        meta.urgentExit = true;
      } else if (heldSlots >= maxHold) {
        meta.exiting = true;
        meta.urgentExit = true;
      }
    }

    const maxTrancheTok = (c.virtTok * BigInt(CFG.sellImpactBps)) / BPS_DENOM;

    // Exit execution: paced tranche exit to avoid large curve price impact
    if (meta.exiting) {
      if (!pendingSellMints.has(mint) && tokAmt > 0n) {
        const sellTok = (maxTrancheTok > 0n && tokAmt > maxTrancheTok) ? maxTrancheTok : tokAmt;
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
      continue;
    }

    // Partial profit banking ladder (for Climb & Dip books)
    if ((isClimb || isDip) && !pendingSellMints.has(mint)) {
      let bankFrac = 0;
      if (meta.bankedStage === 0 && gainPct >= CFG.bank1At) {
        meta.bankedStage = 1;
        bankFrac = CFG.bank1Frac;
      } else if (meta.bankedStage === 1 && gainPct >= CFG.bank2At) {
        meta.bankedStage = 2;
        bankFrac = CFG.bank2Frac;
      }
      if (bankFrac > 0) {
        const wantTok = (tokAmt * BigInt(Math.round(bankFrac * 1000))) / 1000n;
        const sellTok = maxTrancheTok > 0n && wantTok > maxTrancheTok ? maxTrancheTok : wantTok;
        if (sellTok > 0n) {
          const cid = nextClientId('k');
          orders.push({
            side: 'sell',
            client_id: cid,
            mint,
            token_amount: sellTok.toString(),
            max_slippage_bps: CFG.sellSlippageBps,
          });
          pending.set(cid, { clientId: cid, mint, side: 'sell', reservedCash: 0n });
          pendingSellMints.add(mint);
          continue;
        }
      }
    }

    // True Hammer Adds for primary books (Asymmetric: small initial burst, then pyramid ONLY on green!)
    if ((isClimb || isDip) && meta.bankedStage === 0 && !pendingSellMints.has(mint) && c.realSol <= CFG.maxAddRealSol) {
      const maxAdds = isClimb ? CFG.climbMaxAdds : CFG.dipMaxAdds;
      const addWin = isClimb ? CFG.climbAddWinSlots : CFG.dipAddWinSlots;
      const maxAddGain = isClimb ? CFG.climbMaxAddGain : CFG.dipMaxAddGain;
      const posFrac = isClimb ? CFG.climbPosEqFrac : CFG.dipPosEqFrac;
      const maxPosLamports = BigInt(Math.floor(Number(equity) * posFrac));
      const committed = costLamports + (pendingBuyCostByMint.get(mint) ?? 0n);
      const minG = meta.sentAdds < CFG.dipInitBurstAdds ? CFG.minAddGain : CFG.dipMinGreenAddGain;

      if (
        meta.sentAdds < maxAdds &&
        slot - meta.lastSentSlot >= CFG.addSpacingSlots &&
        heldSlots <= addWin &&
        gainPct >= minG &&
        gainPct <= maxAddGain &&
        committed < maxPosLamports
      ) {
        const cap = (c.realSol * BigInt(caps.max_order_bps_of_real_reserve) * BigInt(CFG.reserveSafetyBps)) / (BPS_DENOM * 100n);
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

  // 5. New entry evaluation (Prioritized: Book 1 Climb > Book 2 Dip > Book 3 Breadth)
  const equityGuardTriggered = peakEquity > 0n && Number(equity) < Number(peakEquity) * CFG.equityGuardRatio;
  if (!equityGuardTriggered) {
    const openOrPending = new Set<string>([...heldMap.keys(), ...pendingBuyMints]);
    let availableSlots = caps.max_open_positions - openOrPending.size;

    const candidates: Array<{ mint: string; book: BookKind; priority: number; maxStake: bigint; c: CoinStats }> = [];

    for (const mint of touchedMints) {
      const c = coins.get(mint);
      if (!c || c.complete || openOrPending.has(mint) || slot < c.cooldownUntil) continue;
      if (c.maxPrice <= 0) continue;

      while (c.recentW.length > 0 && slot - c.recentW[0].slot > CFG.climbWinSlots) c.recentW.shift();
      while (c.recent15.length > 0 && slot - c.recent15[0].slot > CFG.recentWindowSlots) c.recent15.shift();

      const maxBuy = batchMaxBuy.get(mint) ?? 0;
      const netFlow = batchNetSol.get(mint) ?? 0;
      const dd = (c.maxPrice - c.lastPrice) / c.maxPrice;
      const sincePeak = slot - c.peakSlot;

      let chosenBook: BookKind | null = null;
      let priority = 3;
      let maxStake = 0n;

      // Book 1: High-Velocity Broad-Demand Climb
      if (
        CFG.enableClimb &&
        !c.enteredBooks.has('climb') &&
        c.realSol >= CFG.climbMinRSol &&
        c.realSol <= CFG.climbMaxRSol &&
        slot - c.createSlot >= CFG.climbMinAgeSlots &&
        c.recentW.length > 0
      ) {
        const minR = c.recentW[0].rSol;
        const curR = Number(c.realSol) / 1e9;
        if (curR - minR >= CFG.climbMinGainRSol) {
          const uniqW = new Set<string>();
          for (const r of c.recentW) if (r.isBuy) uniqW.add(r.user);
          if (uniqW.size >= CFG.climbMinUniqBuyers) {
            chosenBook = 'climb';
            priority = 1;
            maxStake = BigInt(Math.floor(Number(equity) * CFG.climbPosEqFrac));
          }
        }
      }

      // Book 2: Confirmed Deep Dip-Rebound
      if (
        !chosenBook &&
        !c.enteredBooks.has('dip') &&
        maxBuy >= CFG.dipMinTriggerBuySol &&
        netFlow > 0 &&
        dd >= CFG.dipDdMin &&
        dd <= CFG.dipDdMax &&
        sincePeak >= CFG.minSlotsSincePeak &&
        sincePeak <= CFG.maxSlotsSincePeak &&
        c.peakRealSol >= CFG.dipMinPeakSol &&
        c.realSol >= CFG.dipMinCurSol &&
        c.buyers.size >= CFG.dipMinBuyers
      ) {
        const uniq15 = new Set<string>();
        for (const r of c.recent15) if (r.isBuy) uniq15.add(r.user);
        if (uniq15.size >= CFG.dipMinRecentBuyers) {
          chosenBook = 'dip';
          priority = 2;
          maxStake = BigInt(Math.floor(Number(equity) * CFG.dipPosEqFrac));
        }
      }

      // Book 3: Micro Breadth (only for mid-reserve tokens, never competing with primary books)
      if (
        !chosenBook &&
        !c.enteredBooks.has('breadth') &&
        maxBuy >= CFG.breadthMinTriggerBuySol &&
        netFlow > 0 &&
        dd >= CFG.breadthDdMin &&
        dd <= CFG.breadthDdMax &&
        sincePeak >= CFG.minSlotsSincePeak &&
        sincePeak <= CFG.maxSlotsSincePeak &&
        c.peakRealSol >= CFG.breadthMinPeakSol &&
        c.peakRealSol < CFG.breadthMaxPeakSol &&
        c.realSol >= CFG.breadthMinCurSol &&
        c.buyers.size >= CFG.breadthMinBuyers
      ) {
        const uniq15 = new Set<string>();
        for (const r of c.recent15) if (r.isBuy) uniq15.add(r.user);
        if (uniq15.size >= CFG.breadthMinRecentBuyers) {
          chosenBook = 'breadth';
          priority = 3;
          maxStake = CFG.breadthMaxStake;
        }
      }

      if (chosenBook) {
        candidates.push({ mint, book: chosenBook, priority, maxStake, c });
      }
    }

    candidates.sort((a, b) => a.priority - b.priority);

    for (const cand of candidates) {
      if (orders.length >= caps.max_orders_per_batch || availableSlots <= 0) break;
      if (cand.book === 'breadth' && availableSlots <= CFG.primaryReservedSlots) continue;

      const cap = (cand.c.realSol * BigInt(caps.max_order_bps_of_real_reserve) * BigInt(CFG.reserveSafetyBps)) / (BPS_DENOM * 100n);
      const availCash = freeCash > txFee * 3n ? freeCash - txFee * 3n : 0n;
      let amt = cap < cand.maxStake ? cap : cand.maxStake;
      if (amt > availCash) amt = availCash;
      if (amt < CFG.minOrderLamports) continue;

      const cid = nextClientId('b');
      orders.push({
        side: 'buy',
        client_id: cid,
        mint: cand.mint,
        quote_lamports: amt.toString(),
        max_slippage_bps: CFG.buySlippageBps,
      });
      cand.c.enteredBooks.add(cand.book);
      const reserve = amt + txFee;
      pending.set(cid, { clientId: cid, mint: cand.mint, side: 'buy', reservedCash: reserve, book: cand.book, isInitial: true });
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
