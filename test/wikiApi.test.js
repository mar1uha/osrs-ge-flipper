import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createWikiApi, DEFAULT_USER_AGENT } from '../lib/wikiApi.js';

function fakeApi({ cacheDir } = {}) {
  const state = { calls: [], time: 1_000_000, fail: false };
  const fetch = async (url, options) => {
    state.calls.push({ url, options });
    if (state.fail) return { ok: false, status: 503 };
    const body = url.endsWith('/mapping') ? [{ id: 1 }] : { data: { call: state.calls.length } };
    return { ok: true, status: 200, json: async () => body };
  };
  return { state, api: createWikiApi({ fetch, now: () => state.time, cacheDir }) };
}

test('every request sends the custom User-Agent', async () => {
  const { api, state } = fakeApi();
  await Promise.all([api.mapping(), api.latest(), api.hourly(), api.timeseries(561, '5m')]);
  assert.equal(state.calls.length, 4);
  for (const { options } of state.calls) {
    assert.equal(options.headers['User-Agent'], DEFAULT_USER_AGENT);
  }
  assert.ok(state.calls.some(({ url }) => url.endsWith('/timeseries?id=561&timestep=5m')));
});

test('caches, and shares simultaneous requests', async () => {
  const { api, state } = fakeApi();
  await Promise.all([api.latest(), api.latest(), api.latest()]);
  await api.latest();
  assert.equal(state.calls.length, 1);
  state.time += 31_000;
  await api.latest();
  assert.equal(state.calls.length, 2);
});

test('keeps old data when a refresh fails, then recovers', async () => {
  const { api, state } = fakeApi();
  const first = await api.latest();
  state.fail = true;
  state.time += 31_000;
  const second = await api.latest();
  assert.deepEqual(second.data, first.data);
  assert.equal(second.fetchedAt, first.fetchedAt);
  assert.equal(second.stale, true);
  assert.match(second.error, /503/);
  await api.latest();
  assert.equal(state.calls.length, 2, 'waits before retrying');
  state.fail = false;
  state.time += 16_000;
  assert.equal((await api.latest()).stale, false);
});

test('history fetches each past hour once', async () => {
  const HOUR = 3600;
  const calls = [];
  let newest = 100 * HOUR;
  let time = 0;
  const fetch = async (url) => {
    calls.push(url);
    const timestamp = Number(new URL(url).searchParams.get('timestamp')) || newest;
    return { ok: true, json: async () => ({ timestamp, data: { 1: { hour: timestamp / HOUR } } }) };
  };
  const api = createWikiApi({ fetch, now: () => time });
  const hours = async (count) => (await api.history(count)).data.map((hour) => hour[1].hour);

  assert.deepEqual(await hours(4), [100, 99, 98, 97]);
  assert.equal((await api.history(4)).endsAt, 101 * HOUR);
  assert.deepEqual(await hours(8), [100, 99, 98, 97, 96, 95, 94, 93]);
  assert.equal(calls.length, 8);

  const night = await api.hours([95 * HOUR, 70 * HOUR, 70 * HOUR]);
  assert.deepEqual([...night.values()].map((hour) => hour[1].hour), [95, 70]);
  assert.equal(calls.length, 9, 'shares the hours already fetched');
  calls.pop();

  newest += HOUR;
  time += 61_000;
  assert.deepEqual(await hours(4), [101, 100, 99, 98]);
  assert.equal(calls.length, 10, 'only the new hour and the one just finished');
});

test('fails clearly when there is no old data', async () => {
  const { api, state } = fakeApi();
  state.fail = true;
  await assert.rejects(api.latest(), /503/);
});

test('mapping is kept on disk for 24 hours', async (t) => {
  const cacheDir = await mkdtemp(path.join(os.tmpdir(), 'ge-flipper-'));
  t.after(() => rm(cacheDir, { recursive: true }));
  await fakeApi({ cacheDir }).api.mapping();

  const restarted = fakeApi({ cacheDir });
  assert.deepEqual((await restarted.api.mapping()).data, [{ id: 1 }]);
  assert.equal(restarted.state.calls.length, 0);

  restarted.state.time += 24 * 60 * 60 * 1000;
  await restarted.api.mapping();
  assert.equal(restarted.state.calls.length, 1);

  await writeFile(path.join(cacheDir, 'mapping.json'), '{broken');
  const damaged = fakeApi({ cacheDir });
  await damaged.api.mapping();
  assert.equal(damaged.state.calls.length, 1);
});

test('an hour the API missed is empty, but an outage is an error', async () => {
  const { state } = fakeApi();
  const fetch = async (url) =>
    state.fail ? { ok: false, status: 503 } : { ok: true, json: async () => ({ data: url.endsWith('=7200') ? {} : { 1: {} } }) };
  const api = createWikiApi({ fetch });
  assert.deepEqual([...(await api.hours([3600, 7200])).values()], [{ 1: {} }, {}]);
  state.fail = true;
  await assert.rejects(api.hours([10800]), /503/);
});
