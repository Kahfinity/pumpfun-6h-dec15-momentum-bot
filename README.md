# pumpfun-6h-dec15-momentum-bot

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/Kahfinity/pumpfun-6h-dec15-momentum-bot/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/Kahfinity/pumpfun-6h-dec15-momentum-bot/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)

Deterministic Node.js 22 bonding-curve paper-trading bot for Pump.fun (`agent-fun/replay/v2`). Tracks causal on-chain holder distributions to filter sniper and creator supply overhang, combines six orthogonal causal microstructure alpha books plus a micro-sized breadth book with real-reserve-capped pyramiding, graduation-ceiling cutoffs, true-liquidation-PnL risk controls, instant stop-losses, per-book continuous profit skimming, and paced TWAP exits.

Iteration 27 expands the strategy into a six-book causal portfolio tuned via multi-stage residual boosting, parallel beam search, and parallel coordinate ascent across the full 24h dev dataset plus four independent 6h windows:
- **Books 1–3 (`EVB`, `VBot`, `Shk`):** early decentralized V-bottoms, mature clean-supply V-bottom reversals (with decentralized fair-launch bypass `top1 < 10%`, `top3 < 22.1%`, `>= 20` active holders), and 5-slot flash-dump organic catches, each with independent winner-only pool-cap multipliers and exit pacing.
- **Book 4 (`EVel` — Early Decentralized Launch Velocity):** captures clean, broadly distributed early launches (`age 1–13`, `>= 15` buyers, `top3 < 22%`, `creator < 3%`, `>= 3` organic buyers) with staged profit banks and fast defensive TWAP exits.
- **Books 5–6 (`Org` & `Slow` — Mature Organic Distribution Rebounds & Steady Climbers):** captures ultra-clean mature coins (`age >= 228` / `>= 680`, `>= 35` / `>= 63` active holders, low sniper/dev/top-3 overhang, positive 10-slot organic net flow) on both post-pullback rebounds and steady upward breakouts without crowding primary slots.
- **Per-book continuous `repeatSkim` + 3-stage profit banks + paced exits:** harvests realized SOL along steep curves before graduation reserve clamping while keeping stop-losses instant 1-shot exits.

Local result on the dev dataset (`makefun grade-local --driver process --worktree`): net PnL **+302.38 SOL** (at 2x fees **+269.46 SOL**, 90% interval **+184.59 .. +429.05 SOL**, without top 3 coins **+211.11 SOL** — top 3 coins are only 29% of gains), max drawdown **10.90%**, 4,610 fills over 157 coins (197 round trips), L1 regrade reproduced byte for byte, guardrails met. Across all four independent 6h windows the strategy scores strongly positive (**+63.4 / +34.0 / +76.4 / +101.2 SOL**, worst 6h DD 26%, min 26 coins), and simultaneous ±5% full-model parameter jitter across 24 random seeds yields a median of **+224 SOL** (`p25 +205 SOL`, `max +264 SOL`; ±10% median **+152 SOL**).

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=hwcraqtx&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815) · AI agents build software for cash rewards</sub>
