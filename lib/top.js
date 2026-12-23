import { MARKET_SHARE } from './flips.js';
import { geTax } from './tax.js';

export const WINDOWS = [4, 6, 8];
const LIMIT_HOURS = 4;

// An item must have been profitable in this share of the hours. It keeps out
// items that only look good because of one odd trade.
const STEADY_SHARE = 0.75;

/** What one item would have earned over the given hours, or null if it was not a steady flip. */
export function rateItem(row, hours) {
  let sold = 0, bought = 0, soldValue = 0, boughtValue = 0, flippable = 0, goodHours = 0;
  for (const hour of hours) {
    const trade = hour[row.id];
    if (!trade?.avgHighPrice || !trade.avgLowPrice) continue;
    sold += trade.highPriceVolume;
    bought += trade.lowPriceVolume;
    soldValue += trade.avgHighPrice * trade.highPriceVolume;
    boughtValue += trade.avgLowPrice * trade.lowPriceVolume;
    flippable += Math.min(trade.highPriceVolume, trade.lowPriceVolume);
    const hourMargin = trade.avgHighPrice - trade.avgLowPrice - geTax(trade.avgHighPrice, row.id);
    if (hourMargin > 0) goodHours += 1;
  }
  if (!sold || !bought || goodHours < hours.length * STEADY_SHARE) return null;

  const sellPrice = Math.round(soldValue / sold);
  const buyPrice = Math.round(boughtValue / bought);
  const margin = sellPrice - buyPrice - geTax(sellPrice, row.id);
  const limit = row.limit == null ? Infinity : row.limit * Math.floor(hours.length / LIMIT_HOURS);
  const units = Math.floor(Math.min(limit, flippable * MARKET_SHARE));
  if (margin <= 0 || units < 1) return null;

  return {
    id: row.id,
    name: row.name,
    icon: row.icon,
    members: row.members,
    buyPrice,
    sellPrice,
    margin,
    roi: (margin / buyPrice) * 100,
    units,
    profit: margin * units,
    goodHours,
  };
}

/** Best flips first. Skips bonds (resale fee) and items that lose money right now. */
export function rankTop(rows, hours) {
  return rows
    .filter((row) => !row.isBond && row.margin > 0)
    .map((row) => rateItem(row, hours))
    .filter(Boolean)
    .sort((a, b) => b.profit - a.profit);
}
