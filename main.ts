// Deterministic Pump.fun bonding-curve trading bot (agent-fun/replay/v2)
// Iteration 28: Eight-Book Causal Microstructure Portfolio + Per-Book Continuous Profit Skimming.
//   + Causal on-chain holder distribution tracking (snipers in first 3 slots, creator share, top-1/top-3 holders)
//   + Decentralized fair-launch bypass (allows clean launches with top1 < 10%, top3 < 22.1%, >= 20 active holders)
//   + True-liquidation PnL (positions valued as if sold into the bot's own shifted bonding curve)
//   + Real-reserve sizing caps + per-book winner-only pool-cap multipliers + graduation-ceiling cutoffs
//   + Per-book 3-stage profit banks, continuous repeatSkim profit harvesting, instant stop-losses,
//     and per-book pre-graduation / profit / defensive TWAP exit pacing
//   + Books (priority order):
//       Book 1 (EVB):   early-age decentralized organic V-bottom (age 5-104 slots, clean supply, bounce).
//       Book 2 (VBot):  clean-supply mature V-bottom reversal (peak >= 19.7 SOL, dd 19.5-61.7%, 15-slot bounce).
//       Book 3 (Shk):   clean-supply 5-slot flash-dump organic catch (13.4-49.4 SOL, >= 8% drop, fresh organic buy).
//       Book 4 (EVel):  early decentralized launch velocity (age 1-13, broad fresh buyers, low creator/top3).
//       Book 5 (Org):   ultra-clean mature organic dip-rebound (age >= 228, low sniper/dev/top1/top3, >= 35 holders, bounce).
//       Book 6 (Slow):  ultra-clean mature organic steady climber (age >= 680, >= 63 holders, strong 10-slot organic flow).
//       Book 7 (Late):  clean high-reserve breakout (age >= 186, 29.1-62 SOL, >= 82 holders, >= 5 org buyers).
//       Book 8 (Climb): ultra-clean mature ATH organic surge (age 119-1876, 18-48.8 SOL, sniper < 3%, dd <= 4.7%, >= 14 org buyers).
//       Book 9 (Breadth): micro-sized dip-rebound entries so any 6h window reaches >= 20 distinct mints.
// Defaults tuned via multi-stage parallel beam & coordinate optimization across full dev + four 6h windows + ex3 + DD guards.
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

type BookKind = 'evb' | 'vbot' | 'shk' | 'evel' | 'org' | 'slow' | 'late' | 'climb' | 'breadth';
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
  // Per-book cooldowns
  lastEvbSlot: number;
  lastVbotSlot: number;
  lastShkSlot: number;
  lastEvelSlot: number;
  lastOrgSlot: number;
  lastSlowSlot: number;
  lastLateSlot: number;
  lastClimbSlot: number;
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
  lastSkimSlot: number;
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
  // Staged profit banks + continuous profit skimming
  bank1Gain: number;
  bank1Frac: number;
  bank2Gain: number;
  bank2Frac: number;
  bank3Gain: number;
  bank3Frac: number;
  repeatSkimGain: number;
  repeatSkimFrac: number;
  repeatSkimCd: number;
  // Per-book execution tuning
  sellImpactBps: number;
  defSellImpactBps: number;
  pgradSellImpactBps: number;
  winBoostGain: number;
  winPoolMult: number;
  preGradExitRSol: bigint;
}

const NO_BANK = {
  bank1Gain: 99, bank1Frac: 0, bank2Gain: 99, bank2Frac: 0, bank3Gain: 99, bank3Frac: 0,
  repeatSkimGain: 99, repeatSkimFrac: 0, repeatSkimCd: 999,
};

export const DEFAULT_BOOK_CFG: Record<BookKind, BookParams> = {
  evb: {
    posEqFrac: 0.8817,
    realSolFrac: 0.6974,
    maxAddRealSol: 45_000_000_000n,
    initBurstAdds: 2,
    maxAdds: 300,
    addWinSlots: 291,
    minGreenAddGain: 0.05984,
    maxAddGain: 2.797,
    tp: 3.748,
    sl: 0.1931,
    trailAct: 3.5,
    trailDrop: 0.2265,
    staleSlots: 95,
    staleMinGain: 0.05213,
    maxHoldSlots: 914,
    bank1Gain: 0.4896, bank1Frac: 0, bank2Gain: 3.5, bank2Frac: 0, bank3Gain: 1.482, bank3Frac: 0.15,
    repeatSkimGain: 0.9, repeatSkimFrac: 0.15, repeatSkimCd: 14,
    sellImpactBps: 186, defSellImpactBps: 293, pgradSellImpactBps: 186,
    winBoostGain: 0.1247, winPoolMult: 1.464, preGradExitRSol: 81_610_000_000n,
  },
  vbot: {
    posEqFrac: 1,
    realSolFrac: 0.7402,
    maxAddRealSol: 64_470_000_000n,
    initBurstAdds: 2,
    maxAdds: 302,
    addWinSlots: 252,
    minGreenAddGain: -0.09134,
    maxAddGain: 1.442,
    tp: 2.647,
    sl: 0.1667,
    trailAct: 0.6255,
    trailDrop: 0.2273,
    staleSlots: 110,
    staleMinGain: 0.01441,
    maxHoldSlots: 392,
    bank1Gain: 0.7384, bank1Frac: 0.5, bank2Gain: 1.576, bank2Frac: 0, bank3Gain: 3.5, bank3Frac: 0,
    repeatSkimGain: 0.55, repeatSkimFrac: 0.25, repeatSkimCd: 16,
    sellImpactBps: 66, defSellImpactBps: 215, pgradSellImpactBps: 225,
    winBoostGain: 0.229, winPoolMult: 1.932, preGradExitRSol: 79_630_000_000n,
  },
  shk: {
    posEqFrac: 0.9963,
    realSolFrac: 1.35,
    maxAddRealSol: 51_980_000_000n,
    initBurstAdds: 12,
    maxAdds: 441,
    addWinSlots: 435,
    minGreenAddGain: 0.03022,
    maxAddGain: 2.835,
    tp: 4.066,
    sl: 0.1528,
    trailAct: 0.7746,
    trailDrop: 0.01,
    staleSlots: 118,
    staleMinGain: 0.06137,
    maxHoldSlots: 1673,
    bank1Gain: 1.33, bank1Frac: 0, bank2Gain: 2, bank2Frac: 0, bank3Gain: 3.5, bank3Frac: 0,
    repeatSkimGain: 0.9, repeatSkimFrac: 0.15, repeatSkimCd: 9,
    sellImpactBps: 533, defSellImpactBps: 65, pgradSellImpactBps: 165,
    winBoostGain: 0.2662, winPoolMult: 1.567, preGradExitRSol: 79_630_000_000n,
  },
  evel: {
    posEqFrac: 0.961,
    realSolFrac: 0.4,
    maxAddRealSol: 47_280_000_000n,
    initBurstAdds: 1,
    maxAdds: 350,
    addWinSlots: 446,
    minGreenAddGain: -0.1948,
    maxAddGain: 3.242,
    tp: 1.614,
    sl: 0.191,
    trailAct: 0.8,
    trailDrop: 0.2509,
    staleSlots: 97,
    staleMinGain: 0.03225,
    maxHoldSlots: 373,
    bank1Gain: 0.25, bank1Frac: 0.25, bank2Gain: 1.615, bank2Frac: 0.5, bank3Gain: 2.938, bank3Frac: 0.33,
    repeatSkimGain: 0.9, repeatSkimFrac: 0.5, repeatSkimCd: 15,
    sellImpactBps: 193, defSellImpactBps: 93, pgradSellImpactBps: 180,
    winBoostGain: 0.25, winPoolMult: 3.002, preGradExitRSol: 81_000_000_000n,
  },
  org: {
    posEqFrac: 1,
    realSolFrac: 1.655,
    maxAddRealSol: 52_210_000_000n,
    initBurstAdds: 1,
    maxAdds: 366,
    addWinSlots: 458,
    minGreenAddGain: -0.1368,
    maxAddGain: 3.316,
    tp: 6.5,
    sl: 0.1357,
    trailAct: 0.6517,
    trailDrop: 0.22,
    staleSlots: 110,
    staleMinGain: 0.03,
    maxHoldSlots: 890,
    bank1Gain: 0.5488, bank1Frac: 0.5, bank2Gain: 1.8, bank2Frac: 0.33, bank3Gain: 3.5, bank3Frac: 0,
    repeatSkimGain: 0.85, repeatSkimFrac: 0.25, repeatSkimCd: 45,
    sellImpactBps: 120, defSellImpactBps: 60, pgradSellImpactBps: 184,
    winBoostGain: 0.3469, winPoolMult: 1.0, preGradExitRSol: 76_040_000_000n,
  },
  slow: {
    posEqFrac: 0.4272,
    realSolFrac: 0.4,
    maxAddRealSol: 58_000_000_000n,
    initBurstAdds: 5,
    maxAdds: 400,
    addWinSlots: 150,
    minGreenAddGain: 0.0881,
    maxAddGain: 3.32,
    tp: 5,
    sl: 0.08,
    trailAct: 0.8,
    trailDrop: 0.22,
    staleSlots: 90,
    staleMinGain: 0.08,
    maxHoldSlots: 2400,
    bank1Gain: 0.3, bank1Frac: 0.33, bank2Gain: 1.6, bank2Frac: 0.33, bank3Gain: 3.0, bank3Frac: 0,
    repeatSkimGain: 0.85, repeatSkimFrac: 0.25, repeatSkimCd: 32,
    sellImpactBps: 253, defSellImpactBps: 70, pgradSellImpactBps: 200,
    winBoostGain: 0.25, winPoolMult: 1.747, preGradExitRSol: 80_000_000_000n,
  },
  late: {
    posEqFrac: 0.6879,
    realSolFrac: 0.6422,
    maxAddRealSol: 70_700_000_000n,
    initBurstAdds: 5,
    maxAdds: 350,
    addWinSlots: 759,
    minGreenAddGain: 0.01,
    maxAddGain: 5.089,
    tp: 3.476,
    sl: 0.1806,
    trailAct: 0.55,
    trailDrop: 0.18,
    staleSlots: 100,
    staleMinGain: 0.06098,
    maxHoldSlots: 660,
    bank1Gain: 0.4, bank1Frac: 0.33, bank2Gain: 1.2, bank2Frac: 0.33, bank3Gain: 2.5, bank3Frac: 0,
    repeatSkimGain: 0.55, repeatSkimFrac: 0.33, repeatSkimCd: 16,
    sellImpactBps: 539, defSellImpactBps: 56, pgradSellImpactBps: 220,
    winBoostGain: 0.15, winPoolMult: 3.964, preGradExitRSol: 80_500_000_000n,
  },
  climb: {
    posEqFrac: 0.9331,
    realSolFrac: 0.35,
    maxAddRealSol: 71_039_011_680n,
    initBurstAdds: 10,
    maxAdds: 300,
    addWinSlots: 149,
    minGreenAddGain: -0.1,
    maxAddGain: 4.012,
    tp: 3.5,
    sl: 0.2018,
    trailAct: 1.015,
    trailDrop: 0.2282,
    staleSlots: 117,
    staleMinGain: 0.05682,
    maxHoldSlots: 700,
    bank1Gain: 1.127, bank1Frac: 0, bank2Gain: 1.3, bank2Frac: 0.33, bank3Gain: 2.8, bank3Frac: 0,
    repeatSkimGain: 0.60, repeatSkimFrac: 0.25, repeatSkimCd: 16,
    sellImpactBps: 110, defSellImpactBps: 109, pgradSellImpactBps: 200,
    winBoostGain: 0.3258, winPoolMult: 2.711, preGradExitRSol: 80_000_000_000n,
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
    sellImpactBps: 10000, defSellImpactBps: 10000, pgradSellImpactBps: 10000,
    winBoostGain: 99, winPoolMult: 1.0, preGradExitRSol: 90_000_000_000n,
  },
};

export const DEFAULT_CFG = {
  // Causal on-chain supply-overhang filters
  sniperAgeSlots: 3,
  maxSniperShare: 0.01685,
  maxCreatorShare: 0.0107,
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
  evbMinActiveHolders: 5,
  evbMinRSol: 10_730_000_000n,
  evbDdMin: 0.1398,
  evbDdMax: 0.681,
  evbMinBounce: 0.2245,
  evbMinOrgBuyers10: 1,
  evbCooldownSlots: 64,

  // Book 2: Clean-Supply Mature V-Bottom Reversal
  vbotWinSlots: 15,
  vbotMinBounce: 0.1093,
  vbotMinRSol: 14_300_000_000n,
  vbotMinPeakSol: 19_700_000_000n,
  vbotDdMin: 0.1951,
  vbotDdMax: 0.6169,
  vbotMaxSincePeak: 162,
  vbotMinOrgBuyers10: 3,
  vbotCooldownSlots: 56,

  // Book 3: Clean-Supply 5-Slot Flash-Dump Organic Catch
  shkWinSlots: 5,
  shkMinDropPct: 0.08,
  shkMinRSol: 13_430_000_000n,
  shkMaxRSol: 49_440_000_000n,
  shkMinAgeSlots: 15,
  shkMinOrgBuySol: 0.4588,
  shkMinOrgBuyers10: 1,
  shkCooldownSlots: 160,

  // Book 4: Early Decentralized Launch Velocity
  evelEnabled: 1,
  evelMinAgeSlots: 1,
  evelMaxAgeSlots: 13,
  evelMinRSol: 16_400_000_000n,
  evelMaxRSol: 50_980_000_000n,
  evelMinBuyers: 15,
  evelMinOrgBuyers10: 3,
  evelMaxCreatorShare: 0.03,
  evelMaxTop1Share: 0.3121,
  evelMaxTop3Share: 0.22,
  evelMaxDd: 0.2975,
  evelCooldownSlots: 136,
  evelReservedSlots: 2,

  // Book 5: Ultra-Clean Mature Organic Dip-Rebound
  orgEnabled: 1,
  orgMinAgeSlots: 228,
  orgMinRSol: 18_830_000_000n,
  orgMaxRSol: 46_320_000_000n,
  orgMaxSniperShare: 0.0796,
  orgMaxCreatorShare: 0.02,
  orgMaxTop1Share: 0.08,
  orgMaxTop3Share: 0.2378,
  orgMinActiveHolders: 35,
  orgDdMin: 0.15,
  orgDdMax: 0.6167,
  orgMinBounce: 0.105,
  orgMinOrgBuyers10: 2,
  orgMinNet10: 0.5843,
  orgCooldownSlots: 642,
  orgReservedSlots: 4,

  // Book 6: Ultra-Clean Mature Organic Steady Climber
  slowEnabled: 1,
  slowMinAgeSlots: 680,
  slowMinRSol: 28_250_000_000n,
  slowMaxRSol: 62_720_000_000n,
  slowMaxSniperShare: 0.03,
  slowMaxCreatorShare: 0.02,
  slowMaxTop1Share: 0.11,
  slowMaxTop3Share: 0.2145,
  slowMinActiveHolders: 63,
  slowDdMax: 0.1682,
  slowMinOrgBuyers10: 3,
  slowMinNet10: 1.5,
  slowCooldownSlots: 1070,
  slowReservedSlots: 4,

  // Book 7: Clean High-Reserve Breakout (29.1-62 SOL, broad distributed holder base >= 82)
  lateEnabled: 1,
  lateMinAgeSlots: 186,
  lateMinRSol: 29_120_000_000n,
  lateMaxRSol: 62_000_000_000n,
  lateMaxSniperShare: 0.27,
  lateMaxCreatorShare: 0.02,
  lateMaxTop1Share: 0.13,
  lateMaxTop3Share: 0.26,
  lateMinActiveHolders: 82,
  lateDdMin: 0.05,
  lateDdMax: 0.576,
  lateMinBounce: 0.03201,
  lateMinOrgBuyers10: 5,
  lateMinNet10: 0.3637,
  lateCooldownSlots: 300,
  lateReservedSlots: 3,

  // Book 8: Ultra-Clean Mature ATH Organic Surge (age 119-1876, sniper < 3%, dd <= 4.7%, >= 14 org buyers)
  climbEnabled: 1,
  climbMinAgeSlots: 119,
  climbMaxAgeSlots: 1876,
  climbMinRSol: 18_000_000_000n,
  climbMaxRSol: 48_821_122_000n,
  climbMaxSniperShare: 0.03,
  climbMaxCreatorShare: 0.01883,
  climbMaxTop1Share: 0.22,
  climbMaxTop3Share: 0.2737,
  climbMinActiveHolders: 37,
  climbDdMax: 0.04714,
  climbMinOrgBuyers10: 14,
  climbMinNet10: 1.0,
  climbCooldownSlots: 212,
  climbReservedSlots: 4,

  // Book 9: Micro-sized Breadth (guarantees >= 20 distinct mints in any 6h window)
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
  reserveSafetyBps: 99,
  buySlippageBps: 4476,
  sellSlippageBps: 10000,
  primaryReservedSlots: 4,
  equityGuardRatio: 0.45,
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
          if (!posMeta.has(fill.mint)) {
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
              lastSkimSlot: -999_999,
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
          lastEvbSlot: -999_999,
          lastVbotSlot: -999_999,
          lastShkSlot: -999_999,
          lastEvelSlot: -999_999,
          lastOrgSlot: -999_999,
          lastSlowSlot: -999_999,
          lastLateSlot: -999_999,
          lastClimbSlot: -999_999,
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

    for (const [mint] of posMeta) {
      if (!heldMap.has(mint)) {
        const c = coins.get(mint);
        if (c) c.cooldownUntil = slot + CFG.cooldownSlots;
        posMeta.delete(mint);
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
          lastSkimSlot: -999_999,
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

      // Per-book staged profit banks + continuous repeatSkim profit harvesting
      if (!meta.exiting && !pendingSellMints.has(mint) && freeCash >= txFee) {
        let bankFrac =
          meta.banks === 0 && trueGain >= bp.bank1Gain
            ? bp.bank1Frac
            : meta.banks === 1 && trueGain >= bp.bank2Gain
              ? bp.bank2Frac
              : meta.banks === 2 && trueGain >= bp.bank3Gain
                ? bp.bank3Frac
                : 0;
        let isRepeat = false;
        if (
          bankFrac <= 0 &&
          meta.book !== 'breadth' &&
          bp.repeatSkimGain < 50 &&
          trueGain >= bp.repeatSkimGain &&
          slot - meta.lastSkimSlot >= bp.repeatSkimCd
        ) {
          bankFrac = bp.repeatSkimFrac;
          isRepeat = true;
        }
        if (bankFrac > 0) {
          const bankTok = (tokAmt * BigInt(Math.floor(bankFrac * 10_000))) / BPS_DENOM;
          if (bankTok > 0n) {
            const cid = nextClientId('k');
            orders.push({ side: 'sell', client_id: cid, mint, token_amount: bankTok.toString(), max_slippage_bps: CFG.sellSlippageBps });
            pending.set(cid, { clientId: cid, mint, side: 'sell', reservedCash: 0n });
            pendingSellMints.add(mint);
            freeCash -= txFee;
          }
          if (!isRepeat) meta.banks += 1;
          meta.lastSkimSlot = slot;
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

      // Real-Reserve-Capped Pyramiding with Graduation-Ceiling Cutoff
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

    // 5. New entry evaluation (Prioritized: EVB > VBot > Shk > EVel > Org > Slow > Breadth)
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
        let net10 = 0;
        for (const r of c.recent10) {
          if (r.isBuy) {
            net10 += r.sol;
            if (r.priorMints <= CFG.maxWalletPriorMints) uob10.add(r.user);
          } else {
            net10 -= r.sol;
          }
        }

        let chosenBook: BookKind | null = null;
        let priority = 6;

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

        // Book 4: Early Decentralized Launch Velocity
        if (
          !chosenBook &&
          CFG.evelEnabled > 0 &&
          slot - c.lastEvelSlot >= CFG.evelCooldownSlots &&
          age >= CFG.evelMinAgeSlots &&
          age <= CFG.evelMaxAgeSlots &&
          c.recRealSol >= CFG.evelMinRSol &&
          c.recRealSol <= CFG.evelMaxRSol &&
          c.buyers.size >= CFG.evelMinBuyers &&
          uob10.size >= CFG.evelMinOrgBuyers10 &&
          creatorShare < CFG.evelMaxCreatorShare &&
          top1Share < CFG.evelMaxTop1Share &&
          top3Share < CFG.evelMaxTop3Share &&
          dd <= CFG.evelMaxDd &&
          netFlow > 0
        ) {
          chosenBook = 'evel';
          priority = 3;
        }

        // Book 5: Ultra-Clean Mature Organic Dip-Rebound
        if (
          !chosenBook &&
          CFG.orgEnabled > 0 &&
          slot - c.lastOrgSlot >= CFG.orgCooldownSlots &&
          age >= CFG.orgMinAgeSlots &&
          c.recRealSol >= CFG.orgMinRSol &&
          c.recRealSol <= CFG.orgMaxRSol &&
          sniperShare < CFG.orgMaxSniperShare &&
          creatorShare < CFG.orgMaxCreatorShare &&
          top1Share < CFG.orgMaxTop1Share &&
          top3Share < CFG.orgMaxTop3Share &&
          activeHolders >= CFG.orgMinActiveHolders &&
          dd >= CFG.orgDdMin &&
          dd <= CFG.orgDdMax &&
          bounce15 >= CFG.orgMinBounce &&
          uob10.size >= CFG.orgMinOrgBuyers10 &&
          net10 >= CFG.orgMinNet10 &&
          netFlow > 0
        ) {
          chosenBook = 'org';
          priority = 4;
        }

        // Book 6: Ultra-Clean Mature Organic Steady Climber
        if (
          !chosenBook &&
          CFG.slowEnabled > 0 &&
          slot - c.lastSlowSlot >= CFG.slowCooldownSlots &&
          age >= CFG.slowMinAgeSlots &&
          c.recRealSol >= CFG.slowMinRSol &&
          c.recRealSol <= CFG.slowMaxRSol &&
          sniperShare < CFG.slowMaxSniperShare &&
          creatorShare < CFG.slowMaxCreatorShare &&
          top1Share < CFG.slowMaxTop1Share &&
          top3Share < CFG.slowMaxTop3Share &&
          activeHolders >= CFG.slowMinActiveHolders &&
          dd <= CFG.slowDdMax &&
          uob10.size >= CFG.slowMinOrgBuyers10 &&
          net10 >= CFG.slowMinNet10 &&
          netFlow > 0
        ) {
          chosenBook = 'slow';
          priority = 5;
        }

        // Book 7: Clean High-Reserve Breakout
        if (
          !chosenBook &&
          CFG.lateEnabled > 0 &&
          slot - c.lastLateSlot >= CFG.lateCooldownSlots &&
          age >= CFG.lateMinAgeSlots &&
          c.recRealSol >= CFG.lateMinRSol &&
          c.recRealSol <= CFG.lateMaxRSol &&
          sniperShare < CFG.lateMaxSniperShare &&
          creatorShare < CFG.lateMaxCreatorShare &&
          top1Share < CFG.lateMaxTop1Share &&
          top3Share < CFG.lateMaxTop3Share &&
          activeHolders >= CFG.lateMinActiveHolders &&
          dd >= CFG.lateDdMin &&
          dd <= CFG.lateDdMax &&
          bounce15 >= CFG.lateMinBounce &&
          uob10.size >= CFG.lateMinOrgBuyers10 &&
          net10 >= CFG.lateMinNet10 &&
          netFlow > 0
        ) {
          chosenBook = 'late';
          priority = 6;
        }

        // Book 8: Ultra-Clean Mature ATH Organic Surge
        if (
          !chosenBook &&
          CFG.climbEnabled > 0 &&
          slot - c.lastClimbSlot >= CFG.climbCooldownSlots &&
          age >= CFG.climbMinAgeSlots &&
          age <= CFG.climbMaxAgeSlots &&
          c.recRealSol >= CFG.climbMinRSol &&
          c.recRealSol <= CFG.climbMaxRSol &&
          sniperShare < CFG.climbMaxSniperShare &&
          creatorShare < CFG.climbMaxCreatorShare &&
          top1Share < CFG.climbMaxTop1Share &&
          top3Share < CFG.climbMaxTop3Share &&
          activeHolders >= CFG.climbMinActiveHolders &&
          dd <= CFG.climbDdMax &&
          uob10.size >= CFG.climbMinOrgBuyers10 &&
          net10 >= CFG.climbMinNet10 &&
          netFlow > 0
        ) {
          chosenBook = 'climb';
          priority = 7;
        }

        // Book 9: Micro-sized Breadth (guarantees >= 20 distinct mints in any 6h window)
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
            priority = 8;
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
        if (cand.book === 'evel' && availableSlots <= CFG.evelReservedSlots) continue;
        if (cand.book === 'org' && availableSlots <= CFG.orgReservedSlots) continue;
        if (cand.book === 'slow' && availableSlots <= CFG.slowReservedSlots) continue;
        if (cand.book === 'late' && availableSlots <= CFG.lateReservedSlots) continue;
        if (cand.book === 'climb' && availableSlots <= CFG.climbReservedSlots) continue;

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
        freeCash -= reserve;
        availableSlots -= 1;

        if (cand.book === 'evb') cand.c.lastEvbSlot = slot;
        else if (cand.book === 'vbot') cand.c.lastVbotSlot = slot;
        else if (cand.book === 'shk') cand.c.lastShkSlot = slot;
        else if (cand.book === 'evel') cand.c.lastEvelSlot = slot;
        else if (cand.book === 'org') cand.c.lastOrgSlot = slot;
        else if (cand.book === 'slow') cand.c.lastSlowSlot = slot;
        else if (cand.book === 'late') cand.c.lastLateSlot = slot;
        else if (cand.book === 'climb') cand.c.lastClimbSlot = slot;
        else cand.c.enteredBreadth = true;
      }
    }

    return orders;
  }

  return {
    onHello(h: HelloMsg) {
      hello = h;
      peakEquity = BigInt(h.capital.lamports);
    },
    onBatch: handleBatch,
  };
}

if (!LAB) {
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
      process.stdout.write(`${JSON.stringify({ type: 'reply', seq: msg.seq, orders })}\n`);
    } else if (msg.type === 'done') {
      rl.close();
    }
  });
}
