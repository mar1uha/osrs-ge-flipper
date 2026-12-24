import assert from 'node:assert/strict';
import test from 'node:test';
import { lastNights, rankOvernight, sleepLength } from '../lib/overnight.js';

const row = (id, extra = {}) => ({ id, name: `Item ${id}`, margin: 5, limit: 100, isBond: false, ...extra });
const trade = (low, high, volume = 5000) => ({
  avgLowPrice: low, avgHighPrice: high, lowPriceVolume: volume, highPriceVolume: volume,
});
const repeat = (count, hour) => Array.from({ length: count }, () => hour);
const night = (id, low, high, { length = 8, volume } = {}) => ({
  sleep: repeat(length, { [id]: trade(low, high, volume) }),
  morning: repeat(3, { [id]: trade(low, high, volume) }),
});
const at = (...args) => new Date(...args).getTime() / 1000;

test('sleep can cross midnight or not', () => {
  assert.equal(sleepLength(23, 7), 8);
  assert.equal(sleepLength(1, 9), 8);
});

test('uses the last nights whose morning is over', () => {
  const [first, second] = lastNights(23, 7, at(2026, 5, 10, 10));
  assert.equal(first.sleep.length, 8);
  assert.equal(first.sleep[0], at(2026, 5, 9, 23));
  assert.equal(first.sleep.at(-1), at(2026, 5, 10, 6));
  assert.deepEqual(first.morning, [7, 8, 9].map((hour) => at(2026, 5, 10, hour)));
  assert.equal(second.sleep[0], at(2026, 5, 8, 23));
  assert.equal(lastNights(23, 7, at(2026, 5, 10, 9))[0].sleep[0], at(2026, 5, 8, 23));
});

test('buys at the recent price and sells at the worst result of the nights', () => {
  const nights = [night(1, 1000, 1300), night(1, 1000, 1200), night(1, 1000, 1500)];
  const [flip] = rankOvernight([row(1)], repeat(4, { 1: trade(1020, 1250) }), nights);
  assert.equal(flip.buyPrice, 1020);
  assert.equal(flip.sellPrice, 1224);
  assert.equal(flip.margin, 204 - 24);
  assert.equal(flip.units, 200, 'the limit resets once in 8 hours');
  assert.equal(flip.profit, 36_000);
});

test('units follow the quietest night', () => {
  const nights = [night(1, 1000, 1200), night(1, 1000, 1200, { volume: 400 }), night(1, 1000, 1200)];
  const [flip] = rankOvernight([row(1, { limit: null })], [{ 1: trade(1000, 1200) }], nights);
  assert.equal(flip.units, 120);
});

test('leaves out losing nights, moved prices, bonds, gaps and current losses', () => {
  const good = night(1, 1000, 1200);
  const recent = [{ 1: trade(1000, 1200) }];
  const count = (rows, now, nights) => rankOvernight(rows, now, nights).length;
  assert.equal(count([row(1)], recent, [good, good, good]), 1);
  assert.equal(count([row(1)], recent, [good, night(1, 1000, 1010), good]), 0);
  assert.equal(count([row(1)], [{ 1: trade(900, 1200) }], [good, good, good]), 0);
  assert.equal(count([row(1)], [{ 1: trade(1100, 1200) }], [good, good, good]), 0);
  assert.equal(count([row(1)], recent, [good, night(2, 1000, 1200), good]), 0);
  assert.equal(count([row(1)], [{ 1: trade(1000, 1010) }], [good, good, good]), 0, 'no margin in recent hours');
  assert.equal(count([row(1)], recent, [good, good, night(1, 1100, 1300)]), 0, 'unstable price');
  assert.equal(count([row(1)], recent, [good, good, night(1, 1000, 1200, { volume: 100 })]), 0, 'quiet night');
  assert.equal(count([row(1)], recent, [good, good, night(1, 1000, 1035)]), 0, 'under 2%');
  assert.equal(count([row(1, { isBond: true })], recent, [good, good, good]), 0);
  assert.equal(count([row(1, { margin: -1 })], recent, [good, good, good]), 0);
});
