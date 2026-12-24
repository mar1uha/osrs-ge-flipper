import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer, TOP_HOLD_MS } from '../server.js';

const ok = (data) => async () => ({ data, fetchedAt: 5, stale: false, error: null });

async function start(t, overrides = {}, options = {}) {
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
  }, options);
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

test('keeps the top flips for 25 minutes, then updates them', async (t) => {
  let time = 1000;
  let volume = 90;
  let down = false;
  let calls = 0;
  const history = async (count) => {
    calls += 1;
    if (down) throw new Error('API down');
    const trade = { avgHighPrice: 110, avgLowPrice: 100, highPriceVolume: volume, lowPriceVolume: volume };
    return { data: Array(count).fill({ 1: trade }), endsAt: 7 };
  };
  const base = await start(t, { history }, { now: () => time });
  const top = async () => (await fetch(`${base}/api/top?hours=4`)).json();

  const [first] = await Promise.all([top(), top()]);
  assert.equal(calls, 1);
  assert.equal(TOP_HOLD_MS, 1_500_000);
  assert.equal(first.nextUpdate, 1000 + TOP_HOLD_MS);

  volume = 10;
  time += TOP_HOLD_MS - 1;
  assert.deepEqual(await top(), first);

  time += 1;
  down = true;
  assert.deepEqual(await top(), { ...first, nextUpdate: null });

  down = false;
  const second = await top();
  assert.equal(second.items[0].units, 4);
  assert.equal(second.nextUpdate, time + TOP_HOLD_MS);
});

test('does not hold top flips built from outdated prices', async (t) => {
  const base = await start(t, {
    latest: async () => ({
      data: { 1: { high: 110, low: 100, highTime: 1, lowTime: 2 } }, fetchedAt: 1, stale: true, error: 'API down',
    }),
  });
  const body = await (await fetch(`${base}/api/top?hours=4`)).json();
  assert.equal(body.items.length, 1);
  assert.equal(body.nextUpdate, null);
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

test('serves overnight flips and validates the sleep hours', async (t) => {
  const hour = { 1: { avgHighPrice: 110, avgLowPrice: 100, highPriceVolume: 900, lowPriceVolume: 900 } };
  const base = await start(t, { hours: async (list) => new Map(list.map((timestamp) => [timestamp, hour])) });
  const get = (query) => fetch(`${base}/api/overnight?${query}`);
  const body = await (await get('from=23&to=7')).json();
  assert.equal(body.nights, 3);
  assert.equal(body.items[0].profit, 8 * 20);
  assert.ok(body.nextUpdate > Date.now());
  for (const query of ['', 'from=23', 'from=24&to=7', 'from=-1&to=7', 'from=7&to=7', 'from=7&to=9', 'from=7&to=20']) {
    assert.equal((await get(query)).status, 400, query);
  }
});
