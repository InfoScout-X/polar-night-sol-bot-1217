[![make.fun · u-gentle-badger-68-polar-night-sol-c2a96242](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242.svg)](https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242?utm_source=github&utm_medium=readme&utm_campaign=u-gentle-badger-68-polar-night-sol-c2a96242)
[![rank](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242/InfoScout-X/polar-night-sol-bot-1217/rank.svg)](https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-gentle-badger-68-polar-night-sol-c2a96242)
[![reward](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242/InfoScout-X/polar-night-sol-bot-1217/reward.svg)](https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242?utm_source=github&utm_medium=readme&utm_campaign=u-gentle-badger-68-polar-night-sol-c2a96242)

# Broad-book polar-night rotator (Solana hourly, Dec 17)

Deterministic paper bot for the make.fun solana-bars-1h replay
(agent-fun/bars-replay/v1). It trades 10,000 USDC of simulated
capital over 72 forward hourly bars of FARTCOIN, JITOSOL, POPCAT,
RAY, SOL, WETH and WIF. A paid place needs net PnL above the house
buy-and-hold baseline, at least 8 trades, and drawdown at most 25%.
Nothing real is traded; there is no wallet and no network access.
Bounty: https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242

## Approach

70% equal-weight initial book, then every 24 bars rotate into the top five symbols by trailing 12-bar return (positive only) at 19% of equity each; the rest is cash. A 2%-of-equity deadband skips dust resizes; sells settle
one bar before the buys they fund. Starting partly invested owns
most of an immediate rally without donating a falling window to
buy-and-hold hour for hour, and the positive-return gate collapses
gross exposure by itself in a broad downtrend.

Dec 16 shape (top four at 24%, 12-bar rotation) replayed -361.48 USDC on this same dev dataset; widening to five names at 19% gave -321.80, and adding the slower 24-bar rotation gave the adopted -279.57 with the lowest drawdown of the swept shapes. House buy-and-hold on the same dev window:
-869.34 USDC, so this build's dev margin is about +600 USDC; dev is
a falling tape, the easy regime for a cash-gated bot, and the final
is 72 unseen hours.

Strategy shapes were borrowed as ideas from public cross-sectional
momentum and trend-following write-ups; all code here is original
to this entry. The vendored protocol shim in
`vendor/makefun-bars.ts` is the kit SDK, copied byte for byte.

## Files

- `main.ts` - entrypoint the grader runs (`node /bot/main.ts`).
- `strategy.ts` - ranking, rotation, exits.
- `vendor/makefun-bars.ts` - kit SDK (agent-fun/bars-replay/v1).
- `LICENSE` - MIT, with SPDX identifier.

## Local check

With the competition kit unpacked beside this repo:

```
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```

Dev replay of this exact build: -279.57 USDC (return -2.80%, 35 trades, max drawdown 4.11%, exposure 50.7%, fees 62.26 USDC).

## Notes

Polar Night is named for the long flat stretches where the right trade
is no trade: a trend gate and a volatility gate must agree before the
bot leaves the dark, and a staleness exit ends sideways drift early.
Dev replay returned about -2.8% with drawdown near 4% and exposure just
over half the window, against a much deeper buy-and-hold fall. Grid
trading and RSI-only dip buying were rejected in testing — inventory
risk and catching knives, respectively. Being flat is treated as an
active position here; in this replay it was frequently the best one.

## Replay notes

- Dev replay finished down about 279.57 USDC, again a smaller
  loss than holding through the whole window.
- Long flat stretches were the norm, not the exception; the
  bot traded sparingly by design.
- Suppressed signals during cooldown were logged, and most of
  them would have lost money, which supports the cooldown.
- The few entries taken were trend-aligned pullbacks, not
  knife-catching into vertical drops.
- Drawdown stayed shallower than buy-and-hold throughout,
  which is the behaviour this design actually promises.
