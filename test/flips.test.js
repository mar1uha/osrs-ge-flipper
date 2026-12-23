import assert from 'node:assert/strict';
import test from 'node:test';
import { buildFlips, NATURE_RUNE_ID } from '../lib/flips.js';

const prices = (low, high) => ({ low, high, lowTime: 100, highTime: 200 });
const volume = (high, low) => ({ highPriceVolume: high, lowPriceVolume: low });
const item = (id, extra = {}) => ({
  id, name: `Item ${id}`, members: true, limit: 100, highalch: 600, icon: 'x.png', ...extra,
});

function flip(mapping, latest, hourly = {}) {
  const result = buildFlips([mapping], { [NATURE_RUNE_ID]: prices(134, 138), ...latest }, hourly);
  return result.items[0];
}

test('calculates every column', () => {
  const row = flip(item(1), { 1: prices(1000, 1100) }, { 1: volume(3000, 2000) });
  assert.equal(row.buyPrice, 1000);
  assert.equal(row.sellPrice, 1100);
  assert.equal(row.tax, 22);
  assert.equal(row.margin, 78);
  assert.equal(row.roi, 7.8);
  assert.equal(row.volume, 5000);
  assert.equal(row.maxProfit, 7800);
  assert.equal(row.capital, 100_000);
  assert.equal(row.alchProfit, 600 - 1000 - 138);
  // 4h * 2000 * 10% = 800 units, above the limit of 100.
  assert.equal(row.potentialProfit, 7800);
});

test('tax can turn a gain into a loss', () => {
  const row = flip(item(1), { 1: prices(1000, 1010) });
  assert.equal(row.margin, -10);
  assert.equal(row.roi, -1);
});

test('missing limit, alch value and nature price give null, not 0', () => {
  const row = flip(
    item(1, { limit: undefined, highalch: undefined }),
    { 1: prices(1000, 1100) },
    { 1: volume(50, 100) },
  );
  assert.equal(row.limit, null);
  assert.equal(row.maxProfit, null);
  assert.equal(row.capital, null);
  assert.equal(row.alchProfit, null);
  assert.equal(row.potentialProfit, 78 * 20);

  const noNature = buildFlips([item(1)], { 1: prices(1000, 1100) }, {});
  assert.equal(noNature.natureRunePrice, null);
  assert.equal(noNature.items[0].alchProfit, null);
});

test('an item with no trades has zero volume and potential', () => {
  const row = flip(item(1), { 1: prices(1000, 5000) });
  assert.equal(row.volume, 0);
  assert.equal(row.potentialProfit, 0);
});

test('a bond has no potential profit, because reselling it costs a fee', () => {
  const row = flip(item(13190), { 13190: prices(1000, 1100) }, { 13190: volume(500, 500) });
  assert.equal(row.margin, 100);
  assert.equal(row.isBond, true);
  assert.equal(row.potentialProfit, null);
});

test('skips items missing either price', () => {
  const latest = { 1: prices(null, 10), 2: prices(10, null), 4: prices(10, 12) };
  const { items } = buildFlips([item(1), item(2), item(3), item(4)], latest, {});
  assert.deepEqual(items.map((row) => row.id), [4]);
});

test('thin or one-sided items rank below popular ones', () => {
  const { items } = buildFlips(
    [item(1), item(2), item(3)],
    { 1: prices(1000, 1100), 2: prices(1000, 9000), 3: prices(1000, 9000) },
    { 1: volume(5000, 5000), 2: volume(1, 1), 3: volume(5000, 0) },
  );
  const [popular, thin, oneSided] = items;
  assert.ok(thin.maxProfit > popular.maxProfit);
  assert.ok(popular.potentialProfit > thin.potentialProfit);
  assert.equal(oneSided.potentialProfit, 0);
});
