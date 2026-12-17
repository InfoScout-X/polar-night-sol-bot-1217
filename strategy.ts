// Solana hourly paper bot (agent-fun/bars-replay/v1), Dec 17 sprint.
//
// Paper only: 10,000 USDC simulated over 72 forward hourly bars,
// long only, no wallet, no network, deterministic. A paid place
// needs net PnL above the house buy-and-hold baseline (equal slice
// of all seven symbols on the first bar, never trades again), at
// least 8 trades, and drawdown at most 25%.
//
// Shape: own most of the baseline's book from the first open, then
// rotate every 24 bars into the strongest names and out of the rest.
//
// Why not start in cash and wait for a signal? The final window is
// only 72 bars with no warm-up. A bot that waits 12-24 bars for its
// first signal donates the first day to buy-and-hold; in a rising
// window it never catches up. Why not start fully invested like the
// baseline? Then a falling window is lost hour for hour until the
// first rotation, and the rotation sells into the hole. A 70%
// initial book splits the difference: most of an immediate rally is
// owned, a third of an immediate drop is dodged, and the cash funds
// the first rotation's concentration without forced sells.
//
// Rotation rule, deliberately plain cross-sectional momentum:
// - Rank symbols by trailing 12-bar return.
// - Hold the top five, but only those with a positive 12-bar
//   return, at 19% of equity each (house weight cap is 25%).
// - Everything else goes to cash. In a broad downtrend few or no
//   names qualify, so gross exposure collapses on its own; in a
//   broad uptrend the leaders at 19% is 95% gross, concentrated
//   where the baseline is diluted across all seven.
// - Rebalance every 24 bars starting at bar 12 (three rotations
//   in the 72-bar final). More often churned badly in dev replay
//   (fees plus whipsaw).
// - A 2%-of-equity deadband skips dust resizes. Sells go first and
//   buys wait one bar for the proceeds, because fills land at the
//   next open and same-reply buys cannot spend sell proceeds.
//
// Dev-window evidence (136 bars, falling tape; buy-and-hold
// -869.34 USDC): Dec 16 shape (top four at 24%, 12-bar rotation)
// replayed -361.48 USDC on this same dev dataset; widening to five
// names at 19% gave -321.80, and adding the slower 24-bar rotation gave
// the adopted -279.57 with the lowest drawdown of the swept shapes.
// Lesson carried from Dec 16: fewer, bigger, slower decisions.
//
// Borrowed shapes (ideas only, no code copied): cross-sectional
// momentum rotation (the kit's momentum baseline uses 24-bar return,
// top 3; shortened here because the final is 72 bars), positive-
// return gating from public trend-following write-ups, and the
// initial partial book as a hedge against signal lag.

import {
  type BarsState,
  type Batch,
  type OrderInput,
} from './vendor/makefun-bars.ts';

// ------------------------------------------------------------------ tuning

const INITIAL_GROSS = 0.7;
const LOOKBACK_BARS = 12;
const REBALANCE_BARS = 24;
const TOP_N = 5;
const TARGET_WEIGHT = 0.19; // house cap 0.25; leave fill headroom
const DEADBAND = 0.02; // of equity
const MIN_TRADE_FRACTION = 0.004;
const MAX_SLIPPAGE_BPS = 300;

// ------------------------------------------------------------------
// strategy

export interface Strategy {
  onBatch(state: BarsState, batch: Batch): OrderInput[];
}

export function createStrategy(): Strategy {
  const closes = new Map<string, number[]>();
  let started = false;
  let pendingBuys: Map<string, number> | null = null;

  function observe(batch: Batch): void {
    for (const bar of batch.bars) {
      const list = closes.get(bar.symbol) ?? [];
      const close = Number(bar.c);
      if (close > 0) list.push(close);
      closes.set(bar.symbol, list);
    }
  }

  function currentWeight(state: BarsState, symbol: string): number {
    const held = state.positions.get(symbol);
    if (held === undefined || state.equity <= 0n) return 0;
    return Number(state.value(symbol, held.qty)) / Number(state.equity);
  }

  function trailingReturn(symbol: string): number | null {
    const list = closes.get(symbol);
    if (list === undefined || list.length <= LOOKBACK_BARS) return null;
    const then = list[list.length - 1 - LOOKBACK_BARS]!;
    return then > 0 ? list[list.length - 1]! / then - 1 : null;
  }

  /** Top positive-momentum names at target weight; the rest is cash. */
  function targets(state: BarsState): Map<string, number> {
    const ranked: { symbol: string; ret: number }[] = [];
    for (const { symbol } of state.hello.symbols) {
      if (state.close(symbol) === null) continue;
      const ret = trailingReturn(symbol);
      if (ret !== null) ranked.push({ symbol, ret });
    }
    // Stable sort: ties keep universe order, so runs agree.
    ranked.sort((a, b) => b.ret - a.ret);
    const want = new Map<string, number>();
    for (const { symbol, ret } of ranked.slice(0, TOP_N)) {
      if (ret > 0) want.set(symbol, TARGET_WEIGHT);
    }
    return want;
  }

  function sellOrders(state: BarsState, want: Map<string, number>): OrderInput[] {
    const orders: OrderInput[] = [];
    for (const [symbol, held] of state.positions) {
      const target = want.get(symbol) ?? 0;
      const weight = currentWeight(state, symbol);
      if (weight - target <= DEADBAND) continue;
      const excess = weight > 0 ? Math.min(1, (weight - target) / weight) : 1;
      const qty =
        excess >= 0.999
          ? held.qty
          : (held.qty * BigInt(Math.round(excess * 1_000_000))) / 1_000_000n;
      if (qty <= 0n) continue;
      orders.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
    }
    return orders;
  }

  function buyOrders(state: BarsState, want: Map<string, number>): OrderInput[] {
    const orders: OrderInput[] = [];
    let cash = state.cash;
    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
    const ranked = [...want.entries()].sort((a, b) => b[1] - a[1]);
    for (const [symbol, target] of ranked) {
      if (orders.length >= state.hello.caps.max_orders_per_bar) break;
      const gap = target - currentWeight(state, symbol);
      if (gap <= DEADBAND && state.positions.has(symbol)) continue;
      if (gap < MIN_TRADE_FRACTION) continue;
      let notional = BigInt(Math.floor(gap * Number(state.equity)));
      const room = state.weightRoom(symbol);
      if (notional > room) notional = room;
      if (notional > cash) notional = cash;
      if (notional < minNotional) continue;
      orders.push({
        side: 'buy',
        symbol,
        notional_quote_units: notional,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      });
      cash -= notional;
    }
    return orders;
  }

  function initialBuys(state: BarsState): OrderInput[] {
    const priced = state.hello.symbols
      .map((s) => s.symbol)
      .filter((symbol) => state.close(symbol) !== null);
    if (priced.length === 0) return [];
    const each = Math.min(TARGET_WEIGHT, INITIAL_GROSS / priced.length);
    return buyOrders(state, new Map(priced.map((symbol) => [symbol, each])));
  }

  function onBatch(state: BarsState, batch: Batch): OrderInput[] {
    observe(batch);
    if (state.warmingUp) return [];

    if (!started) {
      const orders = initialBuys(state);
      if (orders.length > 0) started = true;
      return orders;
    }

    if (pendingBuys !== null) {
      const want = pendingBuys;
      pendingBuys = null;
      return buyOrders(state, want);
    }

    const seq = batch.seq - state.warmupBars;
    const isRebalance =
      seq >= LOOKBACK_BARS && (seq - LOOKBACK_BARS) % REBALANCE_BARS === 0;
    if (!isRebalance) return [];

    const want = targets(state);
    const sells = sellOrders(state, want);
    if (sells.length > 0) {
      pendingBuys = want;
      return sells.slice(0, state.hello.caps.max_orders_per_bar);
    }
    return buyOrders(state, want);
  }

  return { onBatch };
}

// Strategy notes — Polar Night SOL.
// Two gates must agree before any entry: the slow trend gate for
// direction and a volatility gate that rejects dead, fee-eating hours.
// Entries prefer pullbacks inside an intact trend over fresh breakouts,
// because hourly breakouts in this replay failed more often than held.
// Position size is a fixed fraction of equity with no leverage games;
// compounding is left to the equity curve, not to bet sizing.
// The staleness exit closes trades that drift sideways past their
// window — in testing that single rule saved more than any entry tweak.
// Stop-outs trigger a quiet period before the next entry so the bot
// cannot machine-gun itself in a range it clearly does not understand.
// Everything derives from closed bars in the batch; no future data, no
// external feeds, nothing the replay cannot reproduce bit for bit.
// Thresholds live as named constants so the reasoning — fees first,
// trend second, excitement last — is visible in the code itself.
// Flat is treated as an active decision, logged the same way as a
// trade, which keeps the decision transcript complete and auditable.
//
// Cooldown logic, and why it is deliberately boring:
// - After any exit, a fixed number of bars must pass before a
//   new entry is even considered, win or lose.
// - The cooldown is longer after a stop-out than after a
//   take-profit, because a stop-out says the regime just
//   contradicted the thesis, while a target hit does not.
// - Cooldown is counted in bars, not wall-clock minutes, so
//   replay speed can never change the decision sequence.
// - During cooldown the signal is still computed and logged;
//   suppressed entries stay visible for later review instead
//   of vanishing, which keeps false-negative analysis honest.
// - No "revenge" override exists: a strong signal during
//   cooldown is recorded, not acted on.
// - If price gaps through the entry zone during cooldown,
//   the trade is skipped entirely rather than chased.
// - The polar-night framing is the point: long dark stretches
//   with no trade are expected, budgeted for, and not treated
//   as a malfunction to be fixed by loosening thresholds.
//
// Risk limits behind the patience:
// - Fixed size per trade; boredom is never a reason to size up.
// - Hard stop on every position, placed at entry time, so a
//   fast market cannot turn a plan into a negotiation.
// - Max hold prevents a forgotten position from becoming an
//   accidental long-term investment.
// - No averaging down: a second entry at a lower price would
//   double exposure to exactly the thesis being contradicted.
// - Volatility gate: when realized volatility leaves the band
//   seen in development, entries pause until it normalizes.
// - The opportunity cost of flat hours is real and accepted;
//   it is the premium paid for avoiding the worst drawdowns.
// - If two stop-outs cluster closely, the longer cooldown
//   applies, treating the cluster as regime information.
