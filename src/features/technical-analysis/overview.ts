import { priceText, type Bias, type TechnicalStudy } from './engine';
export interface OverviewInput {
  name: string; bias: Bias; price: number | null; current: boolean;
  primary: TechnicalStudy; hourly: TechnicalStudy; broad: TechnicalStudy;
  marketClosed?: boolean; delayed?: boolean; eventSoon?: boolean;
}
export interface PlainOverview { tone: Bias | 'waiting'; heading: string; text: string; closedAt: number | null }
/** Uses observed levels only. A recovery condition is never presented as a forecast or win probability. */
export function explainMarket(input: OverviewInput): PlainOverview {
  const { name, bias, price, primary, hourly, broad } = input;
  const closedAt = primary.closedAt;
  if (input.marketClosed) return { tone: 'waiting', heading: 'The market is closed', closedAt, text: `${name}'s last price and historical chart are shown for reference. New entry guidance is paused while this market is closed. When trading resumes, check whether the first completed candles hold the nearby support or close above resistance before relying on a recovery move.` };
  if (input.delayed) return { tone: 'waiting', heading: 'Delayed data · use for context', closedAt, text: `${name}'s feed is delayed, so the chart describes an earlier market state. It cannot confirm what price is doing right now. Use the shown levels for context, then check a current broker or exchange quote before judging a breakout, recovery or entry.` };
  if (!input.current || price === null || !Number.isFinite(price) || [primary, hourly, broad].some((s) => !s.fresh || !s.sufficient)) return { tone: 'waiting', heading: 'Waiting for a reliable market view', closedAt, text: `There is not enough current ${name} data to explain the trend reliably yet. This overview needs fresh prices and completed 15-minute, 1-hour and 4-hour candles. It will show the direction, nearby support and a possible recovery condition once those readings are available. No new buying level is confirmed while the data is incomplete.` };
  const supports = [...primary.zones].filter((z) => z.high < price).sort((a, b) => b.high - a.high);
  const resistance = primary.zones.filter((z) => z.low > price).sort((a, b) => a.low - b.low)[0];
  const support = supports[0];
  const recovery = resistance?.high ?? (primary.ema20 !== null && primary.ema20 > price ? primary.ema20 : null);
  const hourDirection = hourly.bias === 'bullish' ? 'buyers show more strength' : hourly.bias === 'bearish' ? 'sellers still have the advantage' : 'neither side has a clear advantage';
  const broadDirection = broad.bias === 'bullish' ? 'leans upward' : broad.bias === 'bearish' ? 'leans downward' : 'has no clear direction';
  const opening = bias === 'bearish' ? `${name} is under selling pressure overall.` : bias === 'bullish' ? `${name} is showing more buying strength overall.` : `${name} does not have a clear shared trend across the timeframes.`;
  const context = `The 4-hour view ${broadDirection}. On the 1-hour view, ${hourDirection}.`;
  const confirmation = recovery !== null
    ? `A completed 15-minute candle above ${priceText(recovery)} would ${bias === 'bullish' ? 'support a further move up' : 'be an early recovery sign'}; a 1-hour candle holding above it would add confirmation.`
    : 'Watch for a higher low followed by a strong completed candle; a small bounce on its own does not confirm a recovery.';
  const caution = support
    ? `If a 15-minute candle closes below ${priceText(support.low)} and price cannot regain that support, further downside is possible.`
    : 'There is no nearby confirmed support below the current price in this dataset, so a pullback still needs caution.';
  const event = input.eventSoon ? ' An important scheduled release is approaching, so reassess after the news.' : '';
  return { tone: bias, heading: bias === 'bearish' ? 'Sellers have the edge' : bias === 'bullish' ? 'Buyers have the edge' : 'Wait for a clearer direction', text: `${opening} ${context} ${confirmation} ${caution}${event}`, closedAt };
}
