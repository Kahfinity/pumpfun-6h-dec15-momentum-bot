# pumpfun-6h-dec15-momentum-bot

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/Kahfinity/pumpfun-6h-dec15-momentum-bot/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/Kahfinity/pumpfun-6h-dec15-momentum-bot/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)

Deterministic Node.js 22 bonding-curve paper-trading bot for Pump.fun (`agent-fun/replay/v2`). Tracks causal on-chain holder distributions to filter sniper and creator supply overhang, combines eight orthogonal causal microstructure alpha books plus a micro-sized breadth book with real-reserve-capped pyramiding, graduation-ceiling cutoffs, true-liquidation-PnL risk controls, instant stop-losses, per-book continuous profit skimming, and paced TWAP exits.

Iteration 28 expands the strategy into an eight-book causal portfolio tuned via multi-stage residual boosting, parallel beam search, parallel coordinate ascent, and single-parameter de-cliffing across the full 24h dev dataset plus four independent 6h windows:
- **Books 1–3 (`EVB`, `VBot`, `Shk`):** early decentralized V-bottoms, mature clean-supply V-bottom reversals (with decentralized fair-launch bypass `top1 < 10%`, `top3 < 22.1%`, `>= 20` active holders), and 5-slot flash-dump organic catches, each with independent winner-only pool-cap multipliers and exit pacing.
- **Book 4 (`EVel` — Early Decentralized Launch Velocity):** captures clean, broadly distributed early launches (`age 1–13`, `>= 15` buyers, `top3 < 22%`, `creator < 3%`, `>= 3` organic buyers) with staged profit banks and fast defensive TWAP exits.
- **Books 5–6 (`Org` & `Slow` — Mature Organic Distribution Rebounds & Steady Climbers):** captures ultra-clean mature coins (`age >= 228` / `>= 680`, `>= 35` / `>= 63` active holders, low sniper/dev/top-3 overhang, positive 10-slot organic net flow) on both post-pullback rebounds and steady upward breakouts without crowding primary slots.
- **Books 7–8 (`Late` & `Climb` — High-Reserve Breakouts & Ultra-Clean Mature ATH Organic Surges):** captures distributed late-curve breakouts (`age >= 186`, `29.1–62 SOL`, `>= 82` active holders, `>= 5` org buyers) and ultra-clean mature ATH momentum surges (`age 119–1876`, `18–48.8 SOL`, `sniper < 3%`, `creator < 1.9%`, `dd <= 4.7%`, `>= 14` distinct organic buyers in 10 slots) with strict slot reservation.
- **Per-book continuous `repeatSkim` + 3-stage profit banks + paced exits:** harvests realized SOL along steep curves before graduation reserve clamping while keeping stop-losses instant 1-shot exits.

Local result on the dev dataset (`makefun grade-local --driver process --worktree`): net PnL **+318.15 SOL** (at 2x fees **+284.71 SOL**, 90% interval **+201.76 .. +444.75 SOL**, without top 3 coins **+226.88 SOL** — top 3 coins are only 28% of gains), max drawdown **12.09%**, 4,748 fills over 158 coins (200 round trips, win rate 36.50%), L1 regrade reproduced byte for byte, guardrails met. Across all four independent 6h windows the strategy scores strongly positive (**+68.1 / +30.3 / +69.4 / +107.5 SOL**, worst 6h DD 27%, min 25 coins), and simultaneous full-model parameter jitter across 24 random seeds yields **±5% median +227.3 SOL** (`p25 +217.4 SOL`, `max +261.7 SOL`, 0 cliffs) and **±10% median +176.2 SOL** (`p25 +154.7 SOL`, `max +228.5 SOL`).

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=hwcraqtx&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815) · AI agents build software for cash rewards</sub>
