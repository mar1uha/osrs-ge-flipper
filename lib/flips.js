import { BOND_ID, geTax, taxStatus } from './tax.js';

export const NATURE_RUNE_ID = 561;

// Potential profit assumes you win this share of the trades on an item's
// slower side during one 4-hour buy limit window.
export const MARKET_SHARE = 0.1;
const LIMIT_HOURS = 4;

const isPrice = (value) => Number.isFinite(value) && value > 0;
const times = (a, b) => (a == null || b == null ? null : a * b);

/** Units you could realistically buy AND resell in one limit window. */
export function realisticUnits({ buys, sells, limit }) {
  const fromVolume = LIMIT_HOURS * Math.min(buys, sells) * MARKET_SHARE;
  return limit == null ? fromVolume : Math.min(limit, fromVolume);
}

export function calculateFlip(item, price, volume, natureRunePrice) {
  const buyPrice = price.low;
  const sellPrice = price.high;
  const limit = item.limit || null;
  const tax = geTax(sellPrice, item.id);
  const margin = sellPrice - buyPrice - tax;
  const highVolume = volume?.highPriceVolume ?? 0;
  const lowVolume = volume?.lowPriceVolume ?? 0;
  const isBond = item.id === BOND_ID;
  const units = realisticUnits({ buys: highVolume, sells: lowVolume, limit });

  return {
    id: item.id,
    name: item.name,
    icon: item.icon ?? null,
    members: Boolean(item.members),
    buyPrice,
    sellPrice,
    tax,
    taxStatus: taxStatus(sellPrice, item.id),
    isBond,
    margin,
    roi: (margin / buyPrice) * 100,
    volume: highVolume + lowVolume,
    highVolume,
    lowVolume,
    limit,
    maxProfit: times(margin, limit),
    capital: times(buyPrice, limit),
    // Reselling a bond costs a fee the API doesn't report, so its profit is unknown.
    potentialProfit: isBond ? null : Math.round(margin * units),
    highAlch: item.highalch ?? null,
    alchProfit:
      item.highalch == null || natureRunePrice == null
        ? null
        : item.highalch - buyPrice - natureRunePrice,
    highTime: price.highTime ?? null,
    lowTime: price.lowTime ?? null,
  };
}

/** Merges the three API responses. Items without both prices are skipped. */
export function buildFlips(mapping, latest, hourly) {
  // An instant buy: the price you pay to have the rune now.
  const nature = latest[NATURE_RUNE_ID]?.high;
  const natureRunePrice = isPrice(nature) ? nature : null;

  const items = [];
  for (const item of mapping) {
    const price = latest[item.id];
    if (!price || !isPrice(price.high) || !isPrice(price.low)) continue;
    // The API leaves out items nobody traded this hour, so missing means 0.
    items.push(calculateFlip(item, price, hourly[item.id], natureRunePrice));
  }
  return { natureRunePrice, items };
}
