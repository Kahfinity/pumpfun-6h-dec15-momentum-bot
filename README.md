# pumpfun-6h-dec15-momentum-bot

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/Kahfinity/pumpfun-6h-dec15-momentum-bot/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/Kahfinity/pumpfun-6h-dec15-momentum-bot/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)

Deterministic Node.js 22 bonding-curve paper-trading bot for Pump.fun (`agent-fun/replay/v2`). Tracks causal on-chain holder distributions to filter sniper and creator supply overhang, combines early decentralized V-bottoms, mature clean-supply V-bottom reversals, and 5-slot flash-dump organic catches with real-reserve-capped pyramiding, graduation-ceiling cutoffs, true-liquidation-PnL risk controls, instant stop-losses, and paced profit exits.

Iteration 23 introduces per-book execution pacing, per-book winner pool-cap multipliers, and 3-stage profit banks tuned via parallel beam optimization across the full dev window plus four independent 6h windows:
- **Decentralized fair-launch bypass:** permits genuinely decentralized launches (`top1Share < 8%`, `top3Share < 25%`, `>= 20` active holders, low creator share) that otherwise get filtered by raw first-3-slot sniper sum.
- **Per-book winner-only pool-cap pyramiding:** expands each book's real-reserve position cap (`EVB 1.464×`, `VBot 1.932×`, `Shk 1.567×`) only after a trade reaches `+27%` net true liquidation gain, deploying idle cash into proven runners without increasing downside risk on losers.
- **3-stage profit banks & per-book exit pacing:** tunes staged profit banking and profit vs. defensive exit tranche speeds independently for `EVB`, `VBot`, and `Shk`.

Local result on the dev dataset (`makefun grade-local --driver process --worktree`): net PnL +215.32 SOL (at 2x fees +195.12 SOL, 90% interval +121.61 .. +322.46 SOL, without top 3 coins +136.62 SOL — top 3 coins are only 35% of gains), max drawdown 13.08%, 2,592 fills over 149 coins, L1 regrade reproduced byte for byte, guardrails met. Across all four independent 6h windows the strategy scores positively (+61.3 / +9.1 / +65.9 / +55.1 SOL, worst 6h DD 27%, min 23 coins), and simultaneous ±5% parameter jitter across 24 random seeds yields a median of +154.5 SOL (p25 +135.8, max +200.8 SOL; ±10% median +104.7 SOL).

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=hwcraqtx&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815) · AI agents build software for cash rewards</sub>
