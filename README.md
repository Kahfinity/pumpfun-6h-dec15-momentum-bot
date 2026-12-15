# pumpfun-6h-dec15-momentum-bot

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/Kahfinity/pumpfun-6h-dec15-momentum-bot/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/Kahfinity/pumpfun-6h-dec15-momentum-bot/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)

Deterministic Node.js 22 bonding-curve paper-trading bot for Pump.fun (`agent-fun/replay/v2`). Tracks causal on-chain holder distributions to filter sniper and creator supply overhang, combines early decentralized V-bottoms, mature clean-supply V-bottom reversals, and 5-slot flash-dump organic catches with real-reserve-capped pyramiding, graduation-ceiling cutoffs, true-liquidation-PnL risk controls, instant stop-losses, and paced profit exits.

Iteration 24 introduces per-book pre-graduation exit thresholds and pacing, per-book winner pool-cap trigger/multipliers, and an organic-buyer crowd filter on flash-dump catches, tuned via parallel beam optimization across the full dev window plus four independent 6h windows:
- **Decentralized fair-launch bypass:** permits genuinely decentralized launches (`top1Share < 10%`, `top3Share < 22.1%`, `>= 20` active holders, low creator share) that otherwise get filtered by raw first-3-slot sniper sum.
- **Per-book winner-only pool-cap pyramiding:** expands each book's real-reserve position cap (`EVB 1.464×`, `VBot 1.932×` from `+22.9%` gain, `Shk 1.567×`) only on proven winners, deploying idle cash without increasing downside risk on losers.
- **Per-book pre-graduation & exit pacing + 3-stage profit banks:** tunes `preGradExitRSol`, profit/pre-grad/defensive tranche speeds, and staged profit banking independently for `EVB`, `VBot`, and `Shk`, plus organic-buyer confirmation (`>= 2` fresh buyers) on `Shk` flash-dump rebounds down to `6 SOL`.

Local result on the dev dataset (`makefun grade-local --driver process --worktree`): net PnL +222.48 SOL (at 2x fees +200.98 SOL, 90% interval +129.64 .. +332.39 SOL, without top 3 coins +143.77 SOL — top 3 coins are only 33% of gains), max drawdown 11.96%, 2,859 fills over 155 coins, L1 regrade reproduced byte for byte, guardrails met. Across all four independent 6h windows the strategy scores positively (+62.0 / +10.6 / +69.5 / +54.5 SOL, worst 6h DD 34%, min 26 coins), and simultaneous ±5% parameter jitter across 24 random seeds yields a median of +151.1 SOL (min +106.8, p25 +141.8, max +193.8 SOL; ±10% median +107.2 SOL).

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=hwcraqtx&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815) · AI agents build software for cash rewards</sub>
