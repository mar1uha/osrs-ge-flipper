// Checks the running app against the real API: npm run check:live
// The formulas are written out again here on purpose, so that a mistake in
// lib/ is not repeated by its own check.
import assert from 'node:assert/strict';
import { EXEMPT_ITEMS } from '../lib/tax.js';
import { BASE_URL, createWikiApi, DEFAULT_USER_AGENT } from '../lib/wikiApi.js';

const app = `http://127.0.0.1:${process.env.PORT || 3000}`;
const raw = async (endpoint) =>
  (await fetch(BASE_URL + endpoint, { headers: { 'User-Agent': DEFAULT_USER_AGENT } })).json();

const [mapping, flips, history5m, history1h] = await Promise.all([
  raw('/mapping'),
  fetch(`${app}/api/flips`).then((response) => response.json()),
  createWikiApi().timeseries(561, '5m'),
  createWikiApi().timeseries(561, '1h'),
]);
const byId = new Map(mapping.map((item) => [item.id, item]));

for (const [id, name] of EXEMPT_ITEMS) assert.equal(byId.get(id)?.name, name, `exempt item ${id}`);
console.log(`${EXEMPT_ITEMS.size} exempt IDs match their names`);

assert.ok(flips.items.length > 3000, 'expected thousands of items');
assert.equal(flips.warning, null);
for (const row of flips.items) {
  const { limit, highalch } = byId.get(row.id);
  const twoPercent = Number((BigInt(row.sellPrice) * 2n) / 100n);
  const tax = EXEMPT_ITEMS.has(row.id) ? 0 : twoPercent > 5e6 ? 5e6 : twoPercent;
  assert.equal(row.tax, tax, `${row.name}: tax`);
  assert.equal(row.margin, row.sellPrice - row.buyPrice - tax, `${row.name}: margin`);
  assert.equal(row.maxProfit, limit ? row.margin * limit : null, `${row.name}: max profit`);
  const alch = highalch == null ? null : highalch - row.buyPrice - flips.natureRunePrice;
  assert.equal(row.alchProfit, alch, `${row.name}: alch profit`);
}
console.log(`${flips.items.length} live items recalculated with the same results`);

// Prices move, so compare with raw data and expect nearly all to be unchanged.
const latest = (await raw('/latest')).data;
const same = flips.items.filter(
  (row) => latest[row.id]?.high === row.sellPrice && latest[row.id]?.low === row.buyPrice,
).length;
assert.ok(same / flips.items.length > 0.7, `only ${same} prices match /latest`);
console.log(`${same} of ${flips.items.length} prices are identical to /latest right now`);

assert.ok(history5m.data.length > 10 && history1h.data.length > 10);
console.log(`Price history: ${history5m.data.length} points at 5m, ${history1h.data.length} at 1h`);

for (const status of ['capped', 'exempt', null]) {
  const row = flips.items.filter((r) => r.taxStatus === status).sort((a, b) => b.volume - a.volume)[0];
  console.log(`${status ?? 'normal'}: ${row.name} | buy ${row.buyPrice} sell ${row.sellPrice} tax ${row.tax} margin ${row.margin}`);
}
