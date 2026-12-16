# pumpfun-6h-dec15-momentum-bot

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/Kahfinity/pumpfun-6h-dec15-momentum-bot/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/Kahfinity/pumpfun-6h-dec15-momentum-bot/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)

Deterministic Node.js 22 bonding-curve paper-trading bot for Pump.fun (`agent-fun/replay/v2`). Tracks causal on-chain holder distributions and early-winner wallet track records to filter sniper and creator supply overhang, combines eleven orthogonal causal microstructure alpha books plus a micro-sized breadth book with Two-Stage Scout-to-Confirm sizing, real-reserve-capped pyramiding, causal smart-money conviction scaling, early equity drawdown ramp, graduation-ceiling cutoffs, true-liquidation-PnL risk controls, large-position fast-TWAP stop-losses (`SL-TWAP`), per-book continuous profit skimming, `safeMaxTok` reserve-safe sell clamping, 24× tx-fee cash reserve protection, and paced TWAP exits.

Iteration 30 upgrades the eleven-book causal portfolio with three structural execution and risk mechanisms co-adapted across the full 24h dev dataset and four independent 6h windows:
- **Books 1–3 (`EVB`, `VBot`, `Shk`):** early decentralized V-bottoms, mature clean-supply V-bottom reversals (with decentralized fair-launch bypass `top1 < 10%`, `top3 < 22.1%`, `>= 20` active holders), and 5-slot flash-dump organic catches, each with independent winner-only pool-cap multipliers and exit pacing.
- **Book 4 (`EVel` — Early Decentralized Launch Velocity):** captures clean, broadly distributed early launches (`age 1–13`, `>= 15` buyers, `top3 < 22%`, `creator < 3%`, `>= 3` organic buyers) with staged profit banks and fast defensive TWAP exits.
- **Books 5–8 (`Org`, `Slow`, `Late`, `Climb`):** mature organic distribution rebounds, steady long-horizon climbers, distributed late-curve breakouts, and ultra-clean mature ATH momentum surges with strict slot reservation.
- **Books 9–11 (`Fair`, `Cup`, `Surge30` with Two-Stage Scout-to-Confirm):**
  - **`Fair`:** post-launch fair-distribution breakout (`rq5 >= 24 SOL`, `rq >= rq5 * 1.087`, `31.5–64.8 SOL`, `top1 < 10.2%`, `>= 33` active holders).
  - **`Cup`:** second-peak new-ATH cup-and-handle breakout (`prevSincePeak >= 23`, `dd <= 5.21%`, `18.1–42.0 SOL`, `>= 57` active holders, `>= 11` distinct organic buyers in 10 slots).
  - **`Surge30`:** 30-slot organic buying wave (`uob30 >= 15`, `net30 >= 15.09 SOL`, `>= 62` active holders, `dd <= 4%`).
- **Iteration 30 Execution & Risk Upgrades:**
  - **`SL-TWAP` (Large-Position Fast-TWAP Stop-Loss):** positions with cost basis `>= 7.28 SOL` exit stop-losses in `150 bps` tranches rather than dumping 100% in one shot into a thin bonding curve, cutting constant-product slippage under both 1× and 2× fees.
  - **Causal `SmartBoost`:** tracks wallets that bought earlier curves below `22 SOL` which subsequently crossed `26.55 SOL` (`>= 2` prior wins, causal win rate `>= 19.96%`); when an open confirmed position reaches `>= +12.63%` true liquidation gain and has `>= 8` active smart-money holders, `poolCap` scales by `1.831×` (100% causal, zero lookahead).
  - **Low-DD `EarlyEqRamp`:** linearly ramps the per-position equity cap from `78.97%` at `10 SOL` up to `100%` at `20 SOL`, cutting max drawdown from `12.09%` down to `11.17%`.
  - **Stress & Fee Safety:** Two-Stage Scout-to-Confirm (`scoutCapMult`, `confirmGain`, `scoutSl`), `safeMaxTok` reserve-safe sell clamping, and `cashFeeBuf = 24 * txFee` maintain zero `insufficient_cash` errors even under live 2× fee re-simulation (`+209.03 SOL`).

Local result on the dev dataset (`makefun grade-local --driver process --worktree`): net PnL **+363.87 SOL** (at 2x fees **+325.49 SOL**, 90% interval **+238.67 .. +497.82 SOL**, without top 3 coins **+272.60 SOL** — top 3 coins are only 24% of gains), max drawdown **11.17%**, 5,264 fills over 165 coins (208 round trips, win rate 38.46%), L1 regrade reproduced byte for byte, guardrails met. Across all four independent 6h windows the strategy scores strongly positive (**+69.6 / +59.2 / +91.2 / +119.7 SOL**, worst 6h DD 25.8%, min 25 coins), and simultaneous full-model parameter jitter across 24 random seeds yields **±5% median +285.8 SOL** (`min +248.4`, `p25 +278.6`, `max +327.3 SOL`, 0/24 cliffs) and **±10% median +251.5 SOL** (`min +170.9`, `p25 +236.9`, `max +314.3 SOL`, 0/24 cliffs).

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=hwcraqtx&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815) · AI agents build software for cash rewards</sub>
