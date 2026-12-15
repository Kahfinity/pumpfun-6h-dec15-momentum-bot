# pumpfun-6h-dec15-momentum-bot

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/Kahfinity/pumpfun-6h-dec15-momentum-bot/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/Kahfinity/pumpfun-6h-dec15-momentum-bot/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)

Deterministic Node.js 22 bonding-curve paper-trading bot for Pump.fun (`agent-fun/replay/v2`). Tracks causal on-chain holder distributions to filter sniper and creator supply overhang, combines early decentralized V-bottoms, mature clean-supply V-bottom reversals, and 5-slot flash-dump organic catches with real-reserve-capped pyramiding, graduation-ceiling cutoffs, true-liquidation-PnL risk controls, instant stop-losses, and paced profit exits.

Iteration 22 introduces three structural improvements on top of Iteration 21 and re-tunes across the full dev window plus four independent 6h windows:
- **Decentralized fair-launch bypass:** permits genuinely decentralized launches (`top1Share < 8%`, `top3Share < 25%`, `>= 20` active holders, low creator share) that otherwise get filtered by raw first-3-slot sniper sum.
- **Winner-only pool-cap pyramiding:** expands the real-reserve position cap (`1.464×`) only after a trade reaches `+27%` net true liquidation gain, deploying idle cash into proven runners without increasing downside risk on losers.
- **Multi-book staged profit banks & defensive exit pacing:** extends staged profit banking across `EVB`, `VBot`, and `Shk` with separate defensive pacing on stale/time exits.

Local result on the dev dataset (`makefun grade-local --driver process --worktree`): net PnL +187.01 SOL (at 2x fees +169.85 SOL, 90% interval +101.35 .. +287.59 SOL, without top 3 coins +112.49 SOL), max drawdown 8.74%, 2,087 fills over 145 coins, L1 regrade reproduced byte for byte, guardrails met. Across all four independent 6h windows the strategy scores positively (+58.2 / +9.1 / +63.0 / +43.3 SOL, worst 6h DD 27%, min 23 coins), and simultaneous ±5% parameter jitter across 24 random seeds yields a median of +136.9 SOL (min +107.7 SOL, max +163.4 SOL).

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=hwcraqtx&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815) · AI agents build software for cash rewards</sub>
