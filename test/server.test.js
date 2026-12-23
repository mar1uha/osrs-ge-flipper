import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from '../server.js';

const ok = (data) => async () => ({ data, fetchedAt: 5, stale: false, error: null });

async function start(t, overrides = {}) {
  const server = createServer({
    mapping: ok([{ id: 1, name: 'Thing', members: false, limit: 10, highalch: 5 }]),
    latest: ok({ 1: { high: 110, low: 100, highTime: 1, lowTime: 2 } }),
    hourly: ok({ 1: { highPriceVolume: 10, lowPriceVolume: 20 } }),
    timeseries: ok([]),
    history: async (count) => ({
      data: Array(count).fill({
        1: { avgHighPrice: 110, avgLowPrice: 100, highPriceVolume: 90, lowPriceVolume: 90 },
      }),
      endsAt: 7,
    }),
    ...overrides,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

test('serves flips', async (t) => {
  const body = await (await fetch(`${await start(t)}/api/flips`)).json();
  assert.equal(body.items[0].margin, 8);
  assert.equal(body.updatedAt, 5);
  assert.equal(body.warning, null);
});

test('serves the top flips and validates the window', async (t) => {
  const base = await start(t);
  const body = await (await fetch(`${base}/api/top?hours=4`)).json();
  assert.equal(body.items[0].profit, 80);
  assert.equal(body.endsAt, 7);
  assert.equal((await fetch(`${base}/api/top?hours=5`)).status, 400);
});

test('reports stale data as a warning and total failure as 502', async (t) => {
  const stale = await start(t, {
    hourly: async () => ({ data: {}, fetchedAt: 1, stale: true, error: 'API down' }),
  });
  assert.equal((await (await fetch(`${stale}/api/flips`)).json()).warning, 'API down');
  const broken = await start(t, { latest: async () => { throw new Error('API down'); } });
  assert.equal((await fetch(`${broken}/api/flips`)).status, 502);
});

test('validates timeseries input and only serves known files', async (t) => {
  const base = await start(t);
  const status = async (url) => (await fetch(base + url)).status;
  assert.equal(await status('/api/timeseries?id=561&timestep=1h'), 200);
  assert.equal(await status('/api/timeseries?id=abc'), 400);
  assert.equal(await status('/api/timeseries?id=1&timestep=9y'), 400);
  assert.equal(await status('/package.json'), 404);
  assert.equal(await status('/..%2fpackage.json'), 404);
  assert.equal(await status('/constructor'), 404);
});
