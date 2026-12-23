import assert from 'node:assert/strict';
import test from 'node:test';
import { rankTop } from '../lib/top.js';

const row = (id, extra = {}) => ({ id, name: `Item ${id}`, margin: 5, limit: 100, isBond: false, ...extra });
const trade = (low, high, volume = 1000) => ({
  avgLowPrice: low, avgHighPrice: high, lowPriceVolume: volume, highPriceVolume: volume,
});
const repeat = (count, hour) => Array.from({ length: count }, () => hour);

test('uses volume-weighted averages, tax and the buy limit', () => {
  const hours = [{ 1: trade(1000, 1100, 3000) }, ...repeat(3, { 1: trade(1000, 1200, 1000) })];
  const [top] = rankTop([row(1)], hours);
  assert.equal(top.buyPrice, 1000);
  assert.equal(top.sellPrice, 1150);
  assert.equal(top.margin, 150 - 23);
  assert.equal(top.units, 100);
  assert.equal(top.profit, 12_700);
  assert.equal(top.goodHours, 4);
});

test('the buy limit resets every 4 hours', () => {
  const units = (count) => rankTop([row(1)], repeat(count, { 1: trade(1000, 1100) }))[0].units;
  assert.deepEqual([units(4), units(6), units(8)], [100, 100, 200]);
});

test('with no known limit, units come from volume', () => {
  const [top] = rankTop([row(1, { limit: null })], repeat(4, { 1: trade(1000, 1100, 50) }));
  assert.equal(top.units, 20);
});

test('leaves out one-off spikes, thin items, bonds and current losses', () => {
  const good = { 1: trade(1000, 1100), 3: trade(1000, 1100, 1), 4: trade(1000, 1100), 5: trade(1000, 1100) };
  const hours = [{ ...good, 2: trade(1000, 90_000) }, ...repeat(3, { ...good, 2: trade(1000, 1001) })];
  const rows = [row(1), row(2), row(3), row(4, { isBond: true }), row(5, { margin: -1 })];
  assert.deepEqual(rankTop(rows, hours).map((item) => item.id), [1]);
});

test('sorts by profit', () => {
  const hours = repeat(4, { 1: trade(1000, 1100), 2: trade(1000, 1300) });
  assert.deepEqual(rankTop([row(1), row(2)], hours).map((item) => item.id), [2, 1]);
});
