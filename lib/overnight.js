import { MARKET_SHARE } from './flips.js';
import { geTax } from './tax.js';

export const NIGHTS = 3;
export const MORNING_HOURS = 3;
export const RECENT_HOURS = 4;
export const SLEEP_RANGE = [4, 12];
const LIMIT_HOURS = 4;
const HOUR = 3600;

// You can't react while asleep, so only steady, busy items are worth the risk.
// Without these rules the list lost money when replayed on past nights.
const MAX_MOVE = 0.05; // since last night
const MAX_RANGE = 0.06; // between the cheapest and dearest night
const MIN_VOLUME = 1000; // trades on the quietest night or morning
const MIN_ROI = 0.02;

export const sleepLength = (from, to) => (to - from + 24) % 24;

/**
 * The most recent nights whose morning is already over, newest first.
 * `from` and `to` are local clock hours; the result holds hour timestamps.
 */
export function lastNights(from, to, endsAt, count = NIGHTS) {
  const nights = [];
  for (let daysAgo = 0; nights.length < count; daysAgo += 1) {
    const date = new Date(endsAt * 1000);
    date.setDate(date.getDate() - daysAgo);
    date.setHours(to, 0, 0, 0);
    const wake = Math.floor(date.getTime() / 1000 / HOUR) * HOUR;
    if (wake + MORNING_HOURS * HOUR > endsAt) continue;
    const length = sleepLength(from, to);
    nights.push({
      sleep: Array.from({ length }, (_, i) => wake - (length - i) * HOUR),
      morning: Array.from({ length: MORNING_HOURS }, (_, i) => wake + i * HOUR),
    });
  }
  return nights;
}

/** Average price and total volume on one side of the trades ('Low' or 'High'). */
function average(id, hours, side) {
  let volume = 0, value = 0;
  for (const hour of hours) {
    const price = hour[id]?.[`avg${side}Price`];
    if (!price) continue;
    const traded = hour[id][`${side.toLowerCase()}PriceVolume`];
    volume += traded;
    value += price * traded;
  }
  return volume ? { price: value / volume, volume } : null;
}

/** What buying overnight and selling in the morning should earn, or null if it is not steady. */
export function rateOvernight(row, recent, nights) {
  const current = average(row.id, recent, 'Low');
  const currentHigh = average(row.id, recent, 'High');
  if (!current || !currentHigh) return null;
  const profit = (buy, sell) => sell - buy - geTax(Math.round(sell), row.id);
  if (profit(current.price, currentHigh.price) <= 0) return null;

  const ratios = [];
  const lows = [];
  let tradable = Infinity;
  for (const [index, night] of nights.entries()) {
    const bought = average(row.id, night.sleep, 'Low');
    const sold = average(row.id, night.morning, 'High');
    if (!bought || !sold) return null;
    if (profit(bought.price, sold.price) <= 0) return null;
    if (index === 0 && Math.abs(current.price / bought.price - 1) > MAX_MOVE) return null;
    ratios.push(sold.price / bought.price);
    lows.push(bought.price);
    tradable = Math.min(tradable, bought.volume, sold.volume);
  }

  if (tradable < MIN_VOLUME || Math.max(...lows) / Math.min(...lows) - 1 > MAX_RANGE) return null;

  // Expect no more than the worst of the nights.
  const buyPrice = Math.floor(current.price);
  const sellPrice = Math.floor(buyPrice * Math.min(...ratios));
  const margin = profit(buyPrice, sellPrice);
  const resets = Math.max(1, Math.floor(nights[0].sleep.length / LIMIT_HOURS));
  const limit = row.limit == null ? Infinity : row.limit * resets;
  const units = Math.floor(Math.min(limit, tradable * MARKET_SHARE));
  if (margin <= 0 || margin / buyPrice < MIN_ROI || units < 1) return null;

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
  };
}

/** Best overnight flips first. `recent` and each night's hours are lists of /1h data. */
export function rankOvernight(rows, recent, nights) {
  return rows
    .filter((row) => !row.isBond && row.margin > 0)
    .map((row) => rateOvernight(row, recent, nights))
    .filter(Boolean)
    .sort((a, b) => b.profit - a.profit);
}
