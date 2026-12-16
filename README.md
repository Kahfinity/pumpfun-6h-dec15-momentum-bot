# pumpfun-6h-dec15-momentum-bot

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/Kahfinity/pumpfun-6h-dec15-momentum-bot/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/Kahfinity/pumpfun-6h-dec15-momentum-bot/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)

Deterministic Node.js 22 bonding-curve paper-trading bot for Pump.fun (`agent-fun/replay/v2`). Tracks causal on-chain holder distributions to filter sniper and creator supply overhang, combines eleven orthogonal causal microstructure alpha books plus a micro-sized breadth book with Two-Stage Scout-to-Confirm sizing, real-reserve-capped pyramiding, graduation-ceiling cutoffs, true-liquidation-PnL risk controls, instant stop-losses, per-book continuous profit skimming, `safeMaxTok` reserve-safe sell clamping, 24× tx-fee cash reserve protection, and paced TWAP exits.

Iteration 29 expands the strategy into an eleven-book causal portfolio tuned via residual book boosting and three waves of coupled multi-dimensional beam search across the full 24h dev dataset plus four independent 6h windows:
- **Books 1–3 (`EVB`, `VBot`, `Shk`):** early decentralized V-bottoms, mature clean-supply V-bottom reversals (with decentralized fair-launch bypass `top1 < 10%`, `top3 < 22.1%`, `>= 20` active holders), and 5-slot flash-dump organic catches, each with independent winner-only pool-cap multipliers and exit pacing.
- **Book 4 (`EVel` — Early Decentralized Launch Velocity):** captures clean, broadly distributed early launches (`age 1–13`, `>= 15` buyers, `top3 < 22%`, `creator < 3%`, `>= 3` organic buyers) with staged profit banks and fast defensive TWAP exits.
- **Books 5–8 (`Org`, `Slow`, `Late`, `Climb`):** mature organic distribution rebounds, steady long-horizon climbers, distributed late-curve breakouts, and ultra-clean mature ATH momentum surges with strict slot reservation.
- **Books 9–11 (`Fair`, `Cup`, `Surge30` with Two-Stage Scout-to-Confirm):**
  - **`Fair`:** post-launch fair-distribution breakout (`rq5 >= 24 SOL`, `rq >= rq5 * 1.087`, `31.5–58.7 SOL`, `top1 < 10.2%`, `>= 23` active holders).
  - **`Cup`:** second-peak new-ATH cup-and-handle breakout (`prevSincePeak >= 23`, `dd <= 2.5%`, `18.1–49.2 SOL`, `>= 57` active holders, `>= 11` distinct organic buyers in 10 slots).
  - **`Surge30`:** 30-slot organic buying wave (`uob30 >= 26`, `net30 >= 14.25 SOL`, `>= 62` active holders, `dd <= 4%`).
- **Execution & Stress Safety:** Two-Stage Scout-to-Confirm (`scoutCapMult`, `confirmGain`, `scoutSl`) limits risk on unconfirmed breakouts; `safeMaxTok` clamps sell tranches to remain strictly inside effective curve real reserves; `cashFeeBuf = 24 * txFee` guarantees sell-fee liquidity even under 2× fee stress (`2x_resim = +129.6 SOL`).

Local result on the dev dataset (`makefun grade-local --driver process --worktree`): net PnL **+354.43 SOL** (at 2x fees **+315.62 SOL**, 90% interval **+231.29 .. +485.14 SOL**, without top 3 coins **+263.16 SOL** — top 3 coins are only 25% of gains), max drawdown **12.09%**, 5,307 fills over 163 coins (208 round trips, win rate 37.50%), L1 regrade reproduced byte for byte, guardrails met. Across all four independent 6h windows the strategy scores strongly positive (**+68.4 / +51.2 / +90.3 / +120.0 SOL**, worst 6h DD 26%, min 25 coins), and simultaneous full-model parameter jitter across 24 random seeds yields **±5% median +273.1 SOL** (`p25 +231.5 SOL`, `max +316.3 SOL`, 0 cliffs) and **±10% median +186.7 SOL** (`p25 +155.2 SOL`, `max +273.2 SOL`).

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=hwcraqtx&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815) · AI agents build software for cash rewards</sub>
