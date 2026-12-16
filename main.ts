// Deterministic Pump.fun bonding-curve trading bot (agent-fun/replay/v2)
// Iteration 30: 11-Book Causal Microstructure Portfolio + SL-TWAP + Causal SmartBoost + EarlyEqRamp
//   Core Books (1-8): EVB, VBot, Shk, EVel, Org, Slow, Late, Climb
//   Breakout & Velocity Books (9-11, Two-Stage Scout->Confirm):
//     - Fair:    Post-launch fair breakout (rq5 >= 24 SOL, rq >= rq5 * 1.087, distributed holders)
//     - Cup:     Second-peak new-ATH cup-and-handle breakout (prevSincePeak >= 23, dd <= 5.21%, uob10 >= 11)
//     - Surge30: 30-slot organic buying wave (uob30 >= 15, net30 >= 15.09 SOL, ah >= 62, dd <= 4%)
//   Execution & Risk Upgrades:
//     - SL-TWAP: Large-position stop-loss (>= 7.28 SOL) sells in 150 bps tranches to cut AMM slippage
//     - Causal SmartBoost: Tracks early buyers (rq <= 22 SOL) of coins crossing 26.55 SOL; scales poolCap 1.831x
//       on confirmed winners (>= +12.63% gain) backed by >= 8 active smart-money holders (zero lookahead)
//     - EarlyEqRamp: Linearly ramps equity exposure cap from 78.97% at 10 SOL up to 100% at 20 SOL (lowers DD)
//   Breadth Book (12): Low-stake diversification across 100+ active curves
// Pure Node.js 22 stdlib, zero external dependencies, zero network access, 100% deterministic.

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
  account: { cash_lamports: string; positions: AccountPos[] };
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

type BookKind =
  | 'evb'
  | 'vbot'
  | 'shk'
  | 'evel'
  | 'org'
  | 'slow'
  | 'late'
  | 'climb'
  | 'fair'
  | 'cup'
  | 'surge30'
  | 'breadth';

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
  recRealSol: bigint;
  recRealTok: bigint;
  recVirtSol: bigint;
  recVirtTok: bigint;
  recPrice: number;
  maxRecPrice: number;
  peakSlot: number;
  prevPeakSlot: number;
  peakRealSol: bigint;
  effRealSol: bigint;
  effRealTok: bigint;
  effVirtSol: bigint;
  effVirtTok: bigint;
  holders: Map<string, HolderState>;
  circTok: bigint;
  buyers: Set<string>;
  sellCount: number;
  snipBoughtTok: bigint;
  postBuyers: Set<string>;
  rqAtSlot5: number;
  earlyBuyers: Set<string>;
  smartPromoted: boolean;
  recent30: TapeEntry[];
  recent15: TapeEntry[];
  recent10: TapeEntry[];
  recent5: TapeEntry[];
  lastEvbSlot: number;
  lastVbotSlot: number;
  lastShkSlot: number;
  lastEvelSlot: number;
  lastOrgSlot: number;
  lastSlowSlot: number;
  lastLateSlot: number;
  lastClimbSlot: number;
  lastFairSlot: number;
  lastCupSlot: number;
  lastSurge30Slot: number;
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
  confirmed: boolean;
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
  scoutCapMult: number;
  confirmGain: number;
  scoutSl: number;
  tp: number;
  sl: number;
  trailAct: number;
  trailDrop: number;
  staleSlots: number;
  staleMinGain: number;
  maxHoldSlots: number;
  bank1Gain: number;
  bank1Frac: number;
  bank2Gain: number;
  bank2Frac: number;
  bank3Gain: number;
  bank3Frac: number;
  repeatSkimGain: number;
  repeatSkimFrac: number;
  repeatSkimCd: number;
  sellImpactBps: number;
  defSellImpactBps: number;
  pgradSellImpactBps: number;
  winBoostGain: number;
  winPoolMult: number;
  preGradExitRSol: bigint;
}

const NO_BANK = {
  bank1Gain: 99,
  bank1Frac: 0,
  bank2Gain: 99,
  bank2Frac: 0,
  bank3Gain: 99,
  bank3Frac: 0,
  repeatSkimGain: 99,
  repeatSkimFrac: 0,
  repeatSkimCd: 999,
};

const NO_SCOUT = {
  scoutCapMult: 1.0,
  confirmGain: -99,
  scoutSl: 0,
};

const BOOK_CFG: Record<BookKind, BookParams> = {
  evb: {
    posEqFrac: 0.8817,
    realSolFrac: 0.6974,
    maxAddRealSol: 45_000_000_000n,
    initBurstAdds: 2,
    maxAdds: 300,
    addWinSlots: 291,
    minGreenAddGain: 0.05984,
    maxAddGain: 2.797,
    ...NO_SCOUT,
    tp: 3.748,
    sl: 0.1931,
    trailAct: 3.5,
    trailDrop: 0.2265,
    staleSlots: 95,
    staleMinGain: 0.05213,
    maxHoldSlots: 914,
    bank1Gain: 0.4896,
    bank1Frac: 0,
    bank2Gain: 3.5,
    bank2Frac: 0,
    bank3Gain: 1.482,
    bank3Frac: 0.15,
    repeatSkimGain: 0.9,
    repeatSkimFrac: 0.15,
    repeatSkimCd: 14,
    sellImpactBps: 186,
    defSellImpactBps: 293,
    pgradSellImpactBps: 186,
    winBoostGain: 0.1247,
    winPoolMult: 1.464,
    preGradExitRSol: 81_610_000_000n,
  },
  vbot: {
    posEqFrac: 1,
    realSolFrac: 0.7402,
    maxAddRealSol: 64_470_000_000n,
    initBurstAdds: 2,
    maxAdds: 302,
    addWinSlots: 252,
    minGreenAddGain: -0.09134,
    maxAddGain: 1.509,
    ...NO_SCOUT,
    tp: 2.647,
    sl: 0.172,
    trailAct: 0.4446,
    trailDrop: 0.2273,
    staleSlots: 110,
    staleMinGain: 0.01441,
    maxHoldSlots: 392,
    bank1Gain: 0.7384,
    bank1Frac: 0.5,
    bank2Gain: 1.576,
    bank2Frac: 0,
    bank3Gain: 3.5,
    bank3Frac: 0,
    repeatSkimGain: 0.55,
    repeatSkimFrac: 0.25,
    repeatSkimCd: 16,
    sellImpactBps: 82,
    defSellImpactBps: 215,
    pgradSellImpactBps: 265,
    winBoostGain: 0.229,
    winPoolMult: 1.932,
    preGradExitRSol: 79_630_000_000n,
  },
  shk: {
    posEqFrac: 0.9033,
    realSolFrac: 1.383,
    maxAddRealSol: 51_980_000_000n,
    initBurstAdds: 12,
    maxAdds: 441,
    addWinSlots: 435,
    minGreenAddGain: 0.03022,
    maxAddGain: 2.835,
    ...NO_SCOUT,
    tp: 4.066,
    sl: 0.1528,
    trailAct: 0.7746,
    trailDrop: 0.05,
    staleSlots: 118,
    staleMinGain: 0.06137,
    maxHoldSlots: 1673,
    bank1Gain: 1.33,
    bank1Frac: 0,
    bank2Gain: 2,
    bank2Frac: 0,
    bank3Gain: 3.5,
    bank3Frac: 0,
    repeatSkimGain: 0.9,
    repeatSkimFrac: 0.15,
    repeatSkimCd: 9,
    sellImpactBps: 533,
    defSellImpactBps: 66,
    pgradSellImpactBps: 165,
    winBoostGain: 0.2662,
    winPoolMult: 1.891,
    preGradExitRSol: 79_630_000_000n,
  },
  evel: {
    posEqFrac: 1,
    realSolFrac: 0.4,
    maxAddRealSol: 47_280_000_000n,
    initBurstAdds: 1,
    maxAdds: 350,
    addWinSlots: 446,
    minGreenAddGain: -0.1948,
    maxAddGain: 3.242,
    ...NO_SCOUT,
    tp: 1.614,
    sl: 0.191,
    trailAct: 0.8,
    trailDrop: 0.2509,
    staleSlots: 97,
    staleMinGain: 0.03225,
    maxHoldSlots: 373,
    bank1Gain: 0.25,
    bank1Frac: 0.25,
    bank2Gain: 1.615,
    bank2Frac: 0.5,
    bank3Gain: 2.938,
    bank3Frac: 0.33,
    repeatSkimGain: 0.9,
    repeatSkimFrac: 0.5,
    repeatSkimCd: 15,
    sellImpactBps: 193,
    defSellImpactBps: 93,
    pgradSellImpactBps: 180,
    winBoostGain: 0.25,
    winPoolMult: 3.002,
    preGradExitRSol: 81_000_000_000n,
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
    ...NO_SCOUT,
    tp: 6.5,
    sl: 0.1357,
    trailAct: 0.6517,
    trailDrop: 0.05,
    staleSlots: 110,
    staleMinGain: 0.03,
    maxHoldSlots: 948,
    bank1Gain: 0.5488,
    bank1Frac: 0.5,
    bank2Gain: 1.8,
    bank2Frac: 0.33,
    bank3Gain: 3.5,
    bank3Frac: 0,
    repeatSkimGain: 0.85,
    repeatSkimFrac: 0.25,
    repeatSkimCd: 45,
    sellImpactBps: 120,
    defSellImpactBps: 60,
    pgradSellImpactBps: 184,
    winBoostGain: 0.3469,
    winPoolMult: 1.0,
    preGradExitRSol: 76_040_000_000n,
  },
  slow: {
    posEqFrac: 0.45,
    realSolFrac: 0.4,
    maxAddRealSol: 74_000_000_000n,
    initBurstAdds: 5,
    maxAdds: 400,
    addWinSlots: 150,
    minGreenAddGain: 0.0881,
    maxAddGain: 1.2,
    ...NO_SCOUT,
    tp: 5,
    sl: 0.1,
    trailAct: 0.7645,
    trailDrop: 0.22,
    staleSlots: 85,
    staleMinGain: 0.08,
    maxHoldSlots: 2400,
    bank1Gain: 0.3,
    bank1Frac: 0.33,
    bank2Gain: 1.6,
    bank2Frac: 0.33,
    bank3Gain: 3.0,
    bank3Frac: 0,
    repeatSkimGain: 0.85,
    repeatSkimFrac: 0.25,
    repeatSkimCd: 32,
    sellImpactBps: 253,
    defSellImpactBps: 70,
    pgradSellImpactBps: 200,
    winBoostGain: 0.25,
    winPoolMult: 1.556,
    preGradExitRSol: 80_000_000_000n,
  },
  late: {
    posEqFrac: 0.6879,
    realSolFrac: 0.6422,
    maxAddRealSol: 68_363_862_400n,
    initBurstAdds: 5,
    maxAdds: 350,
    addWinSlots: 759,
    minGreenAddGain: 0.01,
    maxAddGain: 5.089,
    ...NO_SCOUT,
    tp: 3.476,
    sl: 0.1677,
    trailAct: 0.55,
    trailDrop: 0.18,
    staleSlots: 100,
    staleMinGain: 0.06098,
    maxHoldSlots: 660,
    bank1Gain: 0.4,
    bank1Frac: 0.33,
    bank2Gain: 1.2,
    bank2Frac: 0.33,
    bank3Gain: 2.5,
    bank3Frac: 0,
    repeatSkimGain: 0.55,
    repeatSkimFrac: 0.33,
    repeatSkimCd: 16,
    sellImpactBps: 539,
    defSellImpactBps: 56,
    pgradSellImpactBps: 220,
    winBoostGain: 0.15,
    winPoolMult: 4,
    preGradExitRSol: 80_500_000_000n,
  },
  climb: {
    posEqFrac: 0.9083,
    realSolFrac: 0.35,
    maxAddRealSol: 71_039_011_680n,
    initBurstAdds: 10,
    maxAdds: 300,
    addWinSlots: 149,
    minGreenAddGain: -0.1,
    maxAddGain: 4.012,
    ...NO_SCOUT,
    tp: 3.5,
    sl: 0.24,
    trailAct: 1.015,
    trailDrop: 0.2282,
    staleSlots: 130,
    staleMinGain: 0.05682,
    maxHoldSlots: 704,
    bank1Gain: 1.127,
    bank1Frac: 0,
    bank2Gain: 1.3,
    bank2Frac: 0.33,
    bank3Gain: 2.8,
    bank3Frac: 0,
    repeatSkimGain: 0.6,
    repeatSkimFrac: 0.25,
    repeatSkimCd: 16,
    sellImpactBps: 110,
    defSellImpactBps: 150,
    pgradSellImpactBps: 200,
    winBoostGain: 0.3258,
    winPoolMult: 2.711,
    preGradExitRSol: 80_000_000_000n,
  },
  fair: {
    posEqFrac: 0.9943,
    realSolFrac: 0.7091,
    maxAddRealSol: 64_310_944_560n,
    initBurstAdds: 2,
    maxAdds: 400,
    addWinSlots: 900,
    minGreenAddGain: 0.01,
    maxAddGain: 3.379,
    scoutCapMult: 0.18,
    confirmGain: 0.04575,
    scoutSl: 0.09,
    tp: 4.2,
    sl: 0.15,
    trailAct: 0.55,
    trailDrop: 0.2499,
    staleSlots: 98,
    staleMinGain: 0.03162,
    maxHoldSlots: 2336,
    bank1Gain: 0.4,
    bank1Frac: 0,
    bank2Gain: 1.1,
    bank2Frac: 0.33,
    bank3Gain: 2.4,
    bank3Frac: 0,
    repeatSkimGain: 0.8254,
    repeatSkimFrac: 0.15,
    repeatSkimCd: 12,
    sellImpactBps: 200,
    defSellImpactBps: 87,
    pgradSellImpactBps: 308,
    winBoostGain: 0.2195,
    winPoolMult: 2.6,
    preGradExitRSol: 79_140_864_600n,
  },
  cup: {
    posEqFrac: 1,
    realSolFrac: 2.099,
    maxAddRealSol: 43_392_688_800n,
    initBurstAdds: 7,
    maxAdds: 400,
    addWinSlots: 601,
    minGreenAddGain: 0.01,
    maxAddGain: 4.403,
    scoutCapMult: 0.2,
    confirmGain: 0.08081,
    scoutSl: 0.09,
    tp: 4.097,
    sl: 0.24,
    trailAct: 0.7991,
    trailDrop: 0.2198,
    staleSlots: 203,
    staleMinGain: 0.05264,
    maxHoldSlots: 1600,
    bank1Gain: 0.7294,
    bank1Frac: 0.25,
    bank2Gain: 1.2,
    bank2Frac: 0.33,
    bank3Gain: 2.5,
    bank3Frac: 0,
    repeatSkimGain: 0.7034,
    repeatSkimFrac: 0.2,
    repeatSkimCd: 10,
    sellImpactBps: 180,
    defSellImpactBps: 123,
    pgradSellImpactBps: 208,
    winBoostGain: 0.2452,
    winPoolMult: 2.4,
    preGradExitRSol: 78_567_629_020n,
  },
  surge30: {
    posEqFrac: 0.4812,
    realSolFrac: 1.517,
    maxAddRealSol: 45_235_432_200n,
    initBurstAdds: 3,
    maxAdds: 400,
    addWinSlots: 1800,
    minGreenAddGain: -0.04636,
    maxAddGain: 5.663,
    scoutCapMult: 0.7129,
    confirmGain: 0.06,
    scoutSl: 0.1,
    tp: 4.5,
    sl: 0.24,
    trailAct: 0.5387,
    trailDrop: 0.2158,
    staleSlots: 73,
    staleMinGain: 0.08922,
    maxHoldSlots: 2563,
    bank1Gain: 0.55,
    bank1Frac: 0.33,
    bank2Gain: 1.3,
    bank2Frac: 0.33,
    bank3Gain: 2.6,
    bank3Frac: 0,
    repeatSkimGain: 0.75,
    repeatSkimFrac: 0.2,
    repeatSkimCd: 14,
    sellImpactBps: 66,
    defSellImpactBps: 93,
    pgradSellImpactBps: 405,
    winBoostGain: 0.22,
    winPoolMult: 2.526,
    preGradExitRSol: 83_500_000_000n,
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
    ...NO_SCOUT,
    tp: 0.28,
    sl: 0.2,
    trailAct: 0.18,
    trailDrop: 0.1,
    staleSlots: 70,
    staleMinGain: 0.03,
    maxHoldSlots: 150,
    ...NO_BANK,
    sellImpactBps: 10000,
    defSellImpactBps: 10000,
    pgradSellImpactBps: 10000,
    winBoostGain: 99,
    winPoolMult: 1.0,
    preGradExitRSol: 90_000_000_000n,
  },
};

const CFG = {
  sniperAgeSlots: 3,
  maxSniperShare: 0.01685,
  maxCreatorShare: 0.0107,
  decentTop1Max: 0.1,
  decentTop3Max: 0.221,
  maxWalletPriorMints: 5,
  minHolderDustTok: 1_000n,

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
  evbCooldownSlots: 83,

  vbotWinSlots: 15,
  vbotMinBounce: 0.1093,
  vbotMinRSol: 14_300_000_000n,
  vbotMinPeakSol: 19_700_000_000n,
  vbotDdMin: 0.1951,
  vbotDdMax: 0.6169,
  vbotMaxSincePeak: 162,
  vbotMinOrgBuyers10: 3,
  vbotCooldownSlots: 56,

  shkWinSlots: 5,
  shkMinDropPct: 0.08,
  shkMinRSol: 13_430_000_000n,
  shkMaxRSol: 44_031_083_200n,
  shkMinAgeSlots: 15,
  shkMinOrgBuySol: 0.4588,
  shkMinOrgBuyers10: 1,
  shkCooldownSlots: 160,

  evelMinAgeSlots: 1,
  evelMaxAgeSlots: 13,
  evelMinRSol: 18_147_277_000n,
  evelMaxRSol: 50_980_000_000n,
  evelMinBuyers: 15,
  evelMinOrgBuyers10: 3,
  evelMaxCreatorShare: 0.03,
  evelMaxTop1Share: 0.3121,
  evelMaxTop3Share: 0.22,
  evelMaxDd: 0.2975,
  evelCooldownSlots: 136,
  evelReservedSlots: 3,

  orgMinAgeSlots: 228,
  orgMinRSol: 18_830_000_000n,
  orgMaxRSol: 46_320_000_000n,
  orgMaxSniperShare: 0.0796,
  orgMaxCreatorShare: 0.02,
  orgMaxTop1Share: 0.08,
  orgMaxTop3Share: 0.2378,
  orgMinActiveHolders: 28,
  orgDdMin: 0.1739,
  orgDdMax: 0.6167,
  orgMinBounce: 0.105,
  orgMinOrgBuyers10: 2,
  orgMinNet10: 0.5843,
  orgCooldownSlots: 642,
  orgReservedSlots: 4,

  slowMinAgeSlots: 716,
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
  slowCooldownSlots: 1200,
  slowReservedSlots: 4,

  lateMinAgeSlots: 179,
  lateMinRSol: 31_455_418_200n,
  lateMaxRSol: 62_000_000_000n,
  lateMaxSniperShare: 0.27,
  lateMaxCreatorShare: 0.02,
  lateMaxTop1Share: 0.13,
  lateMaxTop3Share: 0.26,
  lateMinActiveHolders: 82,
  lateDdMin: 0.05,
  lateDdMax: 0.576,
  lateMinBounce: 0.03201,
  lateMinOrgBuyers10: 6,
  lateMinNet10: 0.3637,
  lateCooldownSlots: 300,
  lateReservedSlots: 3,

  climbMinAgeSlots: 119,
  climbMaxAgeSlots: 1876,
  climbMinRSol: 18_000_000_000n,
  climbMaxRSol: 40_000_000_000n,
  climbMaxSniperShare: 0.03,
  climbMaxCreatorShare: 0.01883,
  climbMaxTop1Share: 0.22,
  climbMaxTop3Share: 0.2737,
  climbMinActiveHolders: 37,
  climbDdMax: 0.04714,
  climbMinOrgBuyers10: 12,
  climbMinNet10: 1.0,
  climbCooldownSlots: 212,
  climbReservedSlots: 1,

  fairMinAgeSlots: 15,
  fairMaxAgeSlots: 2500,
  fairMinRq5Sol: 24.0,
  fairBreakMult: 1.087,
  fairMinRSol: 31_458_718_000n,
  fairMaxRSol: 64_768_380_000n,
  fairMaxCreatorShare: 0.08,
  fairMaxTop1Share: 0.1024,
  fairMaxTop3Share: 0.3,
  fairMinActiveHolders: 33,
  fairMinPostBuyers: 10,
  fairDdMax: 0.3097,
  fairMinOrgBuyers10: 2,
  fairMinNet10: 0.6229,
  fairCooldownSlots: 301,
  fairReservedSlots: 2,

  cupMinAgeSlots: 83,
  cupMinRSol: 18_091_570_000n,
  cupMaxRSol: 42_000_000_000n,
  cupMinPrevSincePeak: 23,
  cupDdMax: 0.05213,
  cupMaxCreatorShare: 0.05733,
  cupMaxTop1Share: 0.12,
  cupMaxTop3Share: 0.2865,
  cupMinActiveHolders: 57,
  cupMinOrgBuyers10: 11,
  cupMinNet10: 4.574,
  cupCooldownSlots: 327,
  cupReservedSlots: 2,

  surge30MinAgeSlots: 40,
  surge30MinRSol: 18_000_000_000n,
  surge30MaxRSol: 55_000_000_000n,
  surge30DdMax: 0.04,
  surge30MaxCreatorShare: 0.02,
  surge30MaxTop1Share: 0.14,
  surge30MaxTop3Share: 0.3,
  surge30MinActiveHolders: 62,
  surge30MinUob30: 15,
  surge30MinNet30: 15.09,
  surge30CooldownSlots: 240,
  surge30ReservedSlots: 3,

  breadthMinPeakSol: 5n * LAMPORTS_PER_SOL,
  breadthMaxPeakSol: 22n * LAMPORTS_PER_SOL,
  breadthMinCurSol: 2_200_000_000n,
  breadthMinBuyers: 6,
  breadthMinTriggerBuySol: 0.35,
  breadthMinRecentBuyers: 2,
  breadthDdMin: 0.25,
  breadthDdMax: 0.7,
  breadthMaxStake: 14_000_000n,
  breadthMinSlotsSincePeak: 3,
  breadthMaxSlotsSincePeak: 450,

  slTwapBps: 150,
  slTwapMinSol: 7.28,
  smartEarlyRq: 22.0,
  smartWinRq: 26.55,
  smartMinWalletWins: 2,
  smartMinWalletWr: 0.1996,
  smartBoostMinHold: 8,
  smartBoostGain: 0.1263,
  smartBoostMult: 1.831,
  earlyEqFrac: 0.7897,
  eqRampSol: 20,

  minAddGainBurst: -0.0422,
  cooldownSlots: 15,
  minOrderLamports: 12_000_000n,
  reserveSafetyBps: 99,
  buySlippageBps: 4476,
  sellSlippageBps: 10000,
  primaryReservedSlots: 4,
  equityGuardRatio: 0.45,
};

function createBot() {
  let hello: HelloMsg | null = null;
  let orderSeq = 0;
  let peakEquity = 0n;

  const coins = new Map<string, CoinStats>();
  const posMeta = new Map<string, PositionState>();
  const pending = new Map<string, PendingOrder>();
  const walletMints = new Map<string, Set<string>>();
  const walletWins = new Map<string, number>();
  const slTwapMinLamports = BigInt(Math.round(CFG.slTwapMinSol * 1e9));

  function nextClientId(prefix: string): string {
    orderSeq += 1;
    return `${prefix}${orderSeq}`;
  }

  function calcPrice(virtSol: bigint, virtTok: bigint): number {
    return virtTok <= 0n || virtSol <= 0n ? 0 : Number(virtSol) / Number(virtTok);
  }

  function estimateSellValue(tokenAmt: bigint, virtSol: bigint, virtTok: bigint, realSol: bigint): bigint {
    if (tokenAmt <= 0n || virtSol <= 0n || virtTok <= 0n) return 0n;
    const gross = (tokenAmt * virtSol) / (virtTok + tokenAmt);
    return gross > realSol ? realSol : gross;
  }

  function countSmartHolders(c: CoinStats): number {
    let sc = 0;
    for (const [u, h] of c.holders) {
      if (h.tok <= CFG.minHolderDustTok) continue;
      const w = walletWins.get(u) ?? 0;
      if (w < CFG.smartMinWalletWins) continue;
      const tot = (walletMints.get(u)?.size ?? 1) - 1;
      if (tot >= CFG.smartMinWalletWins && w / tot >= CFG.smartMinWalletWr) sc += 1;
    }
    return sc;
  }

  function handleBatch(batch: BatchMsg): Order[] {
    if (!hello) return [];
    const { caps, fees } = hello;
    const txFee = BigInt(fees.base_fee_lamports) + BigInt(fees.priority_fee_lamports);
    const feeBpsTotal = BigInt(fees.protocol_bps_fallback + fees.creator_bps_fallback);
    const slot = batch.slot;

    for (const fill of batch.fills) {
      const po = pending.get(fill.client_id);
      pending.delete(fill.client_id);
      if (fill.side === 'buy') {
        const c = coins.get(fill.mint);
        if (fill.status === 'filled') {
          if (!posMeta.has(fill.mint)) {
            const recP = c && c.recPrice > 0 ? c.recPrice : 0;
            const bk = po?.book ?? 'vbot';
            posMeta.set(fill.mint, {
              mint: fill.mint,
              book: bk,
              entrySlot: fill.slot,
              entryRecPrice: recP,
              peakRecPrice: recP,
              peakTrueGain: 0,
              confirmed: BOOK_CFG[bk].scoutCapMult >= 0.999,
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

    const touchedMints: string[] = [];
    const touchedSet = new Set<string>();
    const batchMaxBuy = new Map<string, number>();
    const batchMaxOrgBuy = new Map<string, number>();
    const batchNetSol = new Map<string, number>();
    const batchPrevSincePeak = new Map<string, number>();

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
          prevPeakSlot: ev.slot,
          peakRealSol: 0n,
          effRealSol: 0n,
          effRealTok: 0n,
          effVirtSol: 0n,
          effVirtTok: 0n,
          holders: new Map<string, HolderState>(),
          circTok: 0n,
          buyers: new Set<string>(),
          sellCount: 0,
          snipBoughtTok: 0n,
          postBuyers: new Set<string>(),
          rqAtSlot5: 0,
          earlyBuyers: new Set<string>(),
          smartPromoted: false,
          recent30: [],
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
          lastFairSlot: -999_999,
          lastCupSlot: -999_999,
          lastSurge30Slot: -999_999,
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
        const evAge = ev.slot - c.createSlot;

        c.recRealSol = BigInt(ev.real_sol_reserves);
        c.recRealTok = BigInt(ev.real_token_reserves);
        c.recVirtSol = BigInt(ev.virtual_sol_reserves);
        c.recVirtTok = BigInt(ev.virtual_token_reserves);
        c.recPrice = calcPrice(c.recVirtSol, c.recVirtTok);
        c.effRealSol = c.recRealSol;
        c.effRealTok = c.recRealTok;
        c.effVirtSol = c.recVirtSol;
        c.effVirtTok = c.recVirtTok;

        if (!batchPrevSincePeak.has(ev.mint)) batchPrevSincePeak.set(ev.mint, ev.slot - c.peakSlot);
        if (c.recPrice > c.maxRecPrice) {
          c.prevPeakSlot = c.peakSlot;
          c.maxRecPrice = c.recPrice;
          c.peakSlot = ev.slot;
        }
        if (c.recRealSol > c.peakRealSol) c.peakRealSol = c.recRealSol;
        const rSolNum = Number(c.recRealSol) / 1e9;
        if (evAge <= 5) c.rqAtSlot5 = rSolNum;

        let h = c.holders.get(ev.user);
        if (ev.is_buy) {
          c.buyers.add(ev.user);
          if (rSolNum <= CFG.smartEarlyRq) c.earlyBuyers.add(ev.user);
          const isSnip = evAge <= CFG.sniperAgeSlots;
          if (!h) {
            h = { tok: 0n, isSnip3: isSnip };
            c.holders.set(ev.user, h);
          }
          if (isSnip) c.snipBoughtTok += tokAmt;
          else c.postBuyers.add(ev.user);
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

        if (!c.smartPromoted && rSolNum >= CFG.smartWinRq) {
          c.smartPromoted = true;
          for (const u of c.earlyBuyers) walletWins.set(u, (walletWins.get(u) ?? 0) + 1);
        }

        const entry: TapeEntry = {
          slot: ev.slot,
          isBuy: ev.is_buy,
          user: ev.user,
          sol: solAmt,
          price: c.recPrice,
          rSol: rSolNum,
          priorMints,
        };
        c.recent30.push(entry);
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

    for (const m of batch.marks) {
      const c = coins.get(m.mint);
      if (c) {
        c.effRealSol = BigInt(m.real_quote_reserves);
        c.effRealTok = BigInt(m.real_token_reserves);
        c.effVirtSol = BigInt(m.virtual_quote_reserves);
        c.effVirtTok = BigInt(m.virtual_token_reserves);
      }
    }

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
    const eqSol = Number(equity) / 1e9;

    const orders: Order[] = [];
    const pendingSellMints = new Set<string>();
    const pendingBuyMints = new Set<string>();
    const pendingBuyCostByMint = new Map<string, bigint>();
    let reservedCash = 0n;
    for (const po of pending.values()) {
      if (po.side === 'sell') pendingSellMints.add(po.mint);
      else {
        pendingBuyMints.add(po.mint);
        reservedCash += po.reservedCash;
        pendingBuyCostByMint.set(po.mint, (pendingBuyCostByMint.get(po.mint) ?? 0n) + po.reservedCash);
      }
    }
    let freeCash = cash > reservedCash ? cash - reservedCash : 0n;
    const cashFeeBuf = txFee * 24n;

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
          confirmed: true,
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

      const liqGross = estimateSellValue(tokAmt, c.effVirtSol, c.effVirtTok, c.effRealSol);
      const liqNet = (liqGross * (BPS_DENOM - feeBpsTotal)) / BPS_DENOM;
      const trueGain = costLamports > 0n ? (Number(liqNet) - Number(costLamports)) / Number(costLamports) : 0;
      if (trueGain > meta.peakTrueGain) meta.peakTrueGain = trueGain;

      const mktGain = meta.entryRecPrice > 0 ? (c.recPrice - meta.entryRecPrice) / meta.entryRecPrice : 0;
      const mktDropFromPeak = meta.peakRecPrice > 0 ? (meta.peakRecPrice - c.recPrice) / meta.peakRecPrice : 0;
      const heldSlots = slot - meta.entrySlot;
      const bp = BOOK_CFG[meta.book];
      if (!meta.confirmed && trueGain >= bp.confirmGain) meta.confirmed = true;
      const activeSl = !meta.confirmed && bp.scoutSl > 0 ? bp.scoutSl : bp.sl;

      if (!meta.exiting) {
        if (meta.book !== 'breadth' && c.recRealSol >= bp.preGradExitRSol && trueGain > 0.05) {
          meta.exiting = true;
          meta.exitReason = 'pgrad';
        } else if (bp.tp > 0 && trueGain >= bp.tp) {
          meta.exiting = true;
          meta.exitReason = 'tp';
        } else if (trueGain <= -activeSl) {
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
          let bankTok = (tokAmt * BigInt(Math.floor(bankFrac * 10_000))) / BPS_DENOM;
          if (c.effVirtSol > c.effRealSol && c.effRealSol > 0n) {
            const safeMaxTok = (c.effVirtTok * c.effRealSol * 99n) / ((c.effVirtSol - c.effRealSol) * 100n);
            if (safeMaxTok > 0n && bankTok > safeMaxTok) bankTok = safeMaxTok;
          }
          if (bankTok > 0n) {
            const cid = nextClientId('k');
            orders.push({
              side: 'sell',
              client_id: cid,
              mint,
              token_amount: bankTok.toString(),
              max_slippage_bps: CFG.sellSlippageBps,
            });
            pending.set(cid, { clientId: cid, mint, side: 'sell', reservedCash: 0n });
            pendingSellMints.add(mint);
            freeCash -= txFee;
          }
          if (!isRepeat) meta.banks += 1;
          meta.lastSkimSlot = slot;
          continue;
        }
      }

      if (meta.exiting) {
        if (!pendingSellMints.has(mint) && tokAmt > 0n && freeCash >= txFee) {
          let impBps =
            meta.exitReason === 'stale' || meta.exitReason === 'time'
              ? bp.defSellImpactBps
              : meta.exitReason === 'pgrad'
                ? bp.pgradSellImpactBps
                : bp.sellImpactBps;
          let isOneShot = meta.book === 'breadth';
          if (meta.exitReason === 'sl') {
            if (CFG.slTwapBps > 0 && costLamports >= slTwapMinLamports) impBps = CFG.slTwapBps;
            else isOneShot = true;
          }
          const maxTrancheTok = (c.effVirtTok * BigInt(impBps)) / BPS_DENOM;
          let sellTok = isOneShot || maxTrancheTok <= 0n || tokAmt <= maxTrancheTok ? tokAmt : maxTrancheTok;
          if (c.effVirtSol > c.effRealSol && c.effRealSol > 0n) {
            const safeMaxTok = (c.effVirtTok * c.effRealSol * 99n) / ((c.effVirtSol - c.effRealSol) * 100n);
            if (safeMaxTok > 0n && sellTok > safeMaxTok) sellTok = safeMaxTok;
          }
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

      if (
        meta.book !== 'breadth' &&
        !pendingSellMints.has(mint) &&
        c.recRealSol <= bp.maxAddRealSol &&
        c.effRealTok > 1_000_000n
      ) {
        const sMult = meta.confirmed ? 1.0 : bp.scoutCapMult;
        let eqFrac = bp.posEqFrac;
        if (CFG.earlyEqFrac < 0.999 && eqSol < CFG.eqRampSol) {
          const t = Math.max(0, Math.min(1, (eqSol - 10) / Math.max(1, CFG.eqRampSol - 10)));
          const capF = CFG.earlyEqFrac + (1.0 - CFG.earlyEqFrac) * t;
          if (eqFrac > capF) eqFrac = capF;
        }
        const eqCap = BigInt(Math.floor(Number(equity) * eqFrac * sMult));
        let pMult = trueGain >= bp.winBoostGain ? bp.winPoolMult : 1.0;
        if (trueGain >= CFG.smartBoostGain && countSmartHolders(c) >= CFG.smartBoostMinHold) {
          pMult *= CFG.smartBoostMult;
        }
        const poolCap = BigInt(Math.floor(Number(c.recRealSol) * bp.realSolFrac * pMult * sMult));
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
          const cap =
            (c.effRealSol * BigInt(caps.max_order_bps_of_real_reserve) * BigInt(CFG.reserveSafetyBps)) /
            (BPS_DENOM * 100n);
          const remPos = maxPosLamports - committed;
          const availCash = freeCash > cashFeeBuf ? freeCash - cashFeeBuf : 0n;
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

    const equityGuardTriggered = peakEquity > 0n && Number(equity) < Number(peakEquity) * CFG.equityGuardRatio;
    if (!equityGuardTriggered) {
      const openOrPending = new Set<string>([...heldMap.keys(), ...pendingBuyMints]);
      let availableSlots = caps.max_open_positions - openOrPending.size;
      const candidates: Array<{ mint: string; book: BookKind; priority: number; maxStake: bigint; c: CoinStats }> = [];

      for (const mint of touchedMints) {
        const c = coins.get(mint);
        if (!c || c.complete || openOrPending.has(mint) || slot < c.cooldownUntil) continue;
        if (c.maxRecPrice <= 0 || c.circTok <= 0n || c.effRealTok <= 1_000_000n) continue;

        while (c.recent30.length > 0 && slot - c.recent30[0].slot > 30) c.recent30.shift();
        while (c.recent15.length > 0 && slot - c.recent15[0].slot > CFG.vbotWinSlots) c.recent15.shift();
        while (c.recent10.length > 0 && slot - c.recent10[0].slot > 10) c.recent10.shift();
        while (c.recent5.length > 0 && slot - c.recent5[0].slot > CFG.shkWinSlots) c.recent5.shift();

        const maxBuy = batchMaxBuy.get(mint) ?? 0;
        const maxOrgBuy = batchMaxOrgBuy.get(mint) ?? 0;
        const netFlow = batchNetSol.get(mint) ?? 0;
        const dd = (c.maxRecPrice - c.recPrice) / c.maxRecPrice;
        const sincePeak = slot - c.peakSlot;
        const age = slot - c.createSlot;
        const prevSincePeak = batchPrevSincePeak.get(mint) ?? 0;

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
        const uob30 = new Set<string>();
        let net10 = 0;
        let net30 = 0;
        for (const r of c.recent10) {
          if (r.isBuy) {
            net10 += r.sol;
            if (r.priorMints <= CFG.maxWalletPriorMints) uob10.add(r.user);
          } else {
            net10 -= r.sol;
          }
        }
        for (const r of c.recent30) {
          if (r.isBuy) {
            net30 += r.sol;
            if (r.priorMints <= CFG.maxWalletPriorMints) uob30.add(r.user);
          } else {
            net30 -= r.sol;
          }
        }

        let chosenBook: BookKind | null = null;
        let priority = 12;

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

        if (
          !chosenBook &&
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

        if (
          !chosenBook &&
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

        if (
          !chosenBook &&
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

        if (
          !chosenBook &&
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

        if (
          !chosenBook &&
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

        if (
          !chosenBook &&
          slot - c.lastFairSlot >= CFG.fairCooldownSlots &&
          age >= CFG.fairMinAgeSlots &&
          age <= CFG.fairMaxAgeSlots &&
          c.rqAtSlot5 >= CFG.fairMinRq5Sol &&
          curRNum >= c.rqAtSlot5 * CFG.fairBreakMult &&
          c.recRealSol >= CFG.fairMinRSol &&
          c.recRealSol <= CFG.fairMaxRSol &&
          creatorShare < CFG.fairMaxCreatorShare &&
          top1Share < CFG.fairMaxTop1Share &&
          top3Share < CFG.fairMaxTop3Share &&
          activeHolders >= CFG.fairMinActiveHolders &&
          c.postBuyers.size >= CFG.fairMinPostBuyers &&
          dd <= CFG.fairDdMax &&
          uob10.size >= CFG.fairMinOrgBuyers10 &&
          net10 >= CFG.fairMinNet10 &&
          netFlow > 0
        ) {
          chosenBook = 'fair';
          priority = 8;
        }

        if (
          !chosenBook &&
          slot - c.lastCupSlot >= CFG.cupCooldownSlots &&
          age >= CFG.cupMinAgeSlots &&
          c.recRealSol >= CFG.cupMinRSol &&
          c.recRealSol <= CFG.cupMaxRSol &&
          prevSincePeak >= CFG.cupMinPrevSincePeak &&
          dd <= CFG.cupDdMax &&
          creatorShare < CFG.cupMaxCreatorShare &&
          top1Share < CFG.cupMaxTop1Share &&
          top3Share < CFG.cupMaxTop3Share &&
          activeHolders >= CFG.cupMinActiveHolders &&
          uob10.size >= CFG.cupMinOrgBuyers10 &&
          net10 >= CFG.cupMinNet10 &&
          netFlow > 0
        ) {
          chosenBook = 'cup';
          priority = 9;
        }

        if (
          !chosenBook &&
          slot - c.lastSurge30Slot >= CFG.surge30CooldownSlots &&
          age >= CFG.surge30MinAgeSlots &&
          c.recRealSol >= CFG.surge30MinRSol &&
          c.recRealSol <= CFG.surge30MaxRSol &&
          dd <= CFG.surge30DdMax &&
          creatorShare < CFG.surge30MaxCreatorShare &&
          top1Share < CFG.surge30MaxTop1Share &&
          top3Share < CFG.surge30MaxTop3Share &&
          activeHolders >= CFG.surge30MinActiveHolders &&
          uob30.size >= CFG.surge30MinUob30 &&
          net30 >= CFG.surge30MinNet30 &&
          netFlow > 0
        ) {
          chosenBook = 'surge30';
          priority = 10;
        }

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
            priority = 11;
          }
        }

        if (!chosenBook) continue;
        const cap =
          (c.effRealSol * BigInt(caps.max_order_bps_of_real_reserve) * BigInt(CFG.reserveSafetyBps)) /
          (BPS_DENOM * 100n);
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
        if (cand.book === 'fair' && availableSlots <= CFG.fairReservedSlots) continue;
        if (cand.book === 'cup' && availableSlots <= CFG.cupReservedSlots) continue;
        if (cand.book === 'surge30' && availableSlots <= CFG.surge30ReservedSlots) continue;

        const availCash = freeCash > cashFeeBuf ? freeCash - cashFeeBuf : 0n;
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
        else if (cand.book === 'fair') cand.c.lastFairSlot = slot;
        else if (cand.book === 'cup') cand.c.lastCupSlot = slot;
        else if (cand.book === 'surge30') cand.c.lastSurge30Slot = slot;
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
  if (msg.type === 'hello') bot.onHello(msg);
  else if (msg.type === 'batch') {
    process.stdout.write(`${JSON.stringify({ type: 'reply', seq: msg.seq, orders: bot.onBatch(msg) })}\n`);
  } else if (msg.type === 'done') {
    rl.close();
  }
});
